/**
 * Reports: a student flags another student, a session or a shared resource; operators review them.
 *
 * Student (approved):
 *   POST /reports { targetType: "student" | "session" | "resource", targetId (public id), reason, details? } → 201 { id }
 *        reason: spam | harassment | inappropriate_content | cheating | other    details: up to 2000 characters
 *        404 TARGET_NOT_FOUND · 400 CANNOT_REPORT_SELF · 409 ALREADY_REPORTED (one open report per target) ·
 *        429 RATE_LIMITED (10 still-open reports in 24 hours)
 * Admin (permission reports.handle):
 *   GET  /admin/reports?status=open|resolved|dismissed&type=student|session|resource&q=&page=&pageSize=
 *        → { items: [Report], total, page, pageSize, counts: { open, resolved, dismissed } }
 *        Report = { id, reason, details, status, createdAt, handledAt, handledBy, note,
 *                   reporter: { id, fullName, matricule },
 *                   target: { type, id, label, sessionId? (resource: its session), accountStatus? (student) } }
 *   POST /admin/reports/:id/resolve | /dismiss { note? } → 204     409 INVALID_TRANSITION if already handled
 * Every decision is written to the change log. The reports table is in 001_schema.sql: the app role can only change the
 * handling columns (status, handled_by, handled_at, resolution_note), so a report itself can't be edited or deleted.
 */
import { Router } from "express";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission, requireStudent, requireVerified } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { audit } from "../admin/audit.js";

export const studentReportsRouter = Router();
export const adminReportsRouter = Router();

export const REPORT_REASONS = ["spam", "harassment", "inappropriate_content", "cheating", "other"];
const REASON_LABELS = {
  spam: "Spam", harassment: "Harassment", inappropriate_content: "Inappropriate content", cheating: "Cheating", other: "Other",
};
const STATUSES = ["open", "resolved", "dismissed"];
const TYPES = ["student", "session", "resource"];
const DAILY_LIMIT = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const invalid = (fields) => new HttpError(422, "VALIDATION_ERROR", Object.values(fields)[0], { fields });

/* ───────────────────────────── students ───────────────────────────── */

/** targetType → how to find the target and which column of `reports` holds it. */
const TARGETS = {
  student: {
    column: "reported_user_id",
    find: "select id from users where public_id = $1 and role = 'student' and deleted_at is null",
  },
  session: { column: "session_id", find: "select id, host_id from study_sessions where public_id = $1" },
  resource: { column: "resource_id", find: "select id, uploader_id from resources where public_id = $1" },
};

studentReportsRouter.post("/", requireAuth, requireStudent, requireVerified, async (req, res) => {
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const target = TARGETS[b.targetType];
  const reason = b.reason;
  const details = text(b.details).trim();
  const bad = {};
  if (!target) bad.targetType = "Choose what you are reporting.";
  if (!REPORT_REASONS.includes(reason)) bad.reason = "Choose a reason.";
  if (details.length > 2000) bad.details = "Use at most 2000 characters.";
  if (reason === "other" && details.length < 10) bad.details = "Tell us what happened (10 characters at least).";
  if (Object.keys(bad).length) throw invalid(bad);

  const targetId = text(b.targetId);
  const row = UUID.test(targetId) ? await queryOne(target.find, [targetId]) : null;
  if (!row) throw new HttpError(404, "TARGET_NOT_FOUND", "We couldn't find what you are reporting.");
  const own = String(row.id) === String(req.user.id) && b.targetType === "student";
  const ownContent = [row.host_id, row.uploader_id].some((id) => id != null && String(id) === String(req.user.id));
  if (own || ownContent) throw new HttpError(400, "CANNOT_REPORT_SELF", "You can't report yourself or your own content.");

  const id = await transaction(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtextextended('report:' || $1::text, 0))", [req.user.id]);
    const { n } = (
      await db.query(
        "select count(*)::int as n from reports where reporter_id = $1 and status = 'open' and created_at > now() - interval '24 hours'",
        [req.user.id],
      )
    ).rows[0];
    if (n >= DAILY_LIMIT) throw new HttpError(429, "RATE_LIMITED", `You can send ${DAILY_LIMIT} reports per day.`);
    try {
      const { rows } = await db.query(
        `insert into reports (reporter_id, ${target.column}, reason, details) values ($1, $2, $3, $4) returning id`,
        [req.user.id, row.id, reason, details || null],
      );
      return rows[0].id;
    } catch (err) {
      if (err.code === "23505") throw new HttpError(409, "ALREADY_REPORTED", "You already reported this. The team will look at it.");
      throw err;
    }
  });
  res.status(201).json({ id: String(id) });
});

/* ───────────────────────────── admin ───────────────────────────── */

const handle = [requireAuth, requirePermission("reports.handle")];

const FROM = `
  from reports r
  join users rp on rp.id = r.reporter_id
  left join users tu on tu.id = r.reported_user_id
  left join study_sessions ts on ts.id = r.session_id
  left join resources tr on tr.id = r.resource_id
  left join study_sessions trs on trs.id = tr.session_id
  left join users hb on hb.id = r.handled_by`;

const TYPE_SQL = `case when r.reported_user_id is not null then 'student'
                       when r.session_id is not null then 'session'
                       when r.resource_id is not null then 'resource' else 'message' end`;

const COLUMNS = `r.id::text as id, r.reason::text as reason, r.details, r.status::text as status, r.created_at, r.handled_at,
  r.resolution_note, hb.full_name as handled_by, rp.public_id as reporter_id, rp.full_name as reporter_name,
  rp.matricule as reporter_matricule, ${TYPE_SQL} as target_type,
  coalesce(tu.public_id, ts.public_id, tr.public_id) as target_id,
  coalesce(tu.full_name, ts.title, tr.title, 'A chat message') as target_label,
  trs.public_id as resource_session_id, tu.status::text as target_account_status`;

/** The API shape of a row of COLUMNS (also used by the admin session detail). */
export const shapeReport = (r) => ({
  id: r.id,
  reason: REASON_LABELS[r.reason] ?? r.reason,
  reasonKey: r.reason,
  details: r.details,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  at: r.created_at.toISOString(),
  handledAt: r.handled_at?.toISOString() ?? null,
  handledBy: r.handled_by,
  resolvedBy: r.handled_by,
  note: r.resolution_note,
  reporter: { id: r.reporter_id, fullName: r.reporter_name, matricule: r.reporter_matricule },
  target: {
    type: r.target_type,
    id: r.target_id,
    label: r.target_label,
    ...(r.resource_session_id && { sessionId: r.resource_session_id }),
    ...(r.target_account_status && { accountStatus: r.target_account_status }),
  },
});

/** Every report about one session (newest first), for GET /admin/sessions/:id. */
export async function reportsForSession(sessionId) {
  const { rows } = await query(`select ${COLUMNS} ${FROM} where r.session_id = $1 order by r.created_at desc, r.id desc`, [sessionId]);
  return rows.map(shapeReport);
}

/**
 * Resolves or dismisses an open report, with an optional note, and logs it. `onlySessionId`: the report must be about
 * that session (the session dialog's route). 404 REPORT_NOT_FOUND, 409 INVALID_TRANSITION.
 */
export async function decideReport(req, reportId, decision, { onlySessionId } = {}) {
  if (!/^\d{1,18}$/.test(String(reportId))) throw new HttpError(404, "REPORT_NOT_FOUND", "Report not found.");
  const status = decision === "resolve" ? "resolved" : decision === "dismiss" ? "dismissed" : null;
  if (!status) throw new HttpError(404, "NOT_FOUND", "Unknown action.");
  const note = text(req.body?.note).trim();
  if (note.length > 1000) throw invalid({ note: "Use at most 1000 characters." });

  await transaction(async (db) => {
    const { rows } = await db.query(`select ${COLUMNS} ${FROM} where r.id = $1 for update of r`, [reportId]);
    const r = rows[0];
    if (!r || (onlySessionId && String((await db.query("select session_id from reports where id = $1", [reportId])).rows[0]?.session_id) !== String(onlySessionId))) {
      throw new HttpError(404, "REPORT_NOT_FOUND", "Report not found.");
    }
    if (r.status !== "open") throw new HttpError(409, "INVALID_TRANSITION", `This report is already ${r.status}.`);
    await db.query(
      "update reports set status = $2::report_status, handled_by = $3, handled_at = now(), resolution_note = $4 where id = $1",
      [reportId, status, req.user.id, note || null],
    );
    await audit(db, req.user, {
      action: status === "resolved" ? "report_resolved" : "report_dismissed",
      category: r.target_type === "student" ? "students" : "sessions",
      target: r.target_id ? { type: r.target_type, id: r.target_id, label: r.target_label } : null,
      reason: note || null,
      changes: [{ field: "report", label: "Report", from: REASON_LABELS[r.reason] ?? r.reason, to: status }],
    });
  });
}

adminReportsRouter.get("/", handle, async (req, res) => {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  };
  const pick = (name, allowed) => {
    const v = text(req.query[name]);
    if (v && !allowed.includes(v)) throw new HttpError(400, "BAD_REQUEST", `Unknown value for "${name}".`);
    return v;
  };
  const type = pick("type", TYPES);
  if (type) add(`${TYPE_SQL} = ?`, type);
  const q = text(req.query.q).trim().slice(0, 100);
  if (q) {
    add(
      `(rp.full_name ilike ? or rp.matricule ilike ? or r.details ilike ? or coalesce(tu.full_name, ts.title, tr.title, '') ilike ?)`,
      `%${q.replace(/[\\%_]/g, "\\$&")}%`,
    );
  }
  const countsWhere = where.length ? `where ${where.join(" and ")}` : "";
  const countsParams = [...params];
  const status = pick("status", STATUSES);
  if (status) add("r.status::text = ?", status);

  const positive = (v, fallback) => (/^[1-9]\d{0,5}$/.test(text(v)) ? Number(v) : fallback);
  const page = positive(req.query.page, 1);
  const pageSize = Math.min(positive(req.query.pageSize, 20), 100);
  const sql = where.length ? `where ${where.join(" and ")}` : "";
  const [rows, total, counts] = await Promise.all([
    query(`select ${COLUMNS} ${FROM} ${sql} order by (r.status = 'open') desc, r.created_at desc, r.id desc limit $${params.length + 1} offset $${params.length + 2}`, [
      ...params,
      pageSize,
      (page - 1) * pageSize,
    ]),
    queryOne(`select count(*)::int as n ${FROM} ${sql}`, params),
    query(`select r.status::text as status, count(*)::int as n ${FROM} ${countsWhere} group by 1`, countsParams),
  ]);
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const c of counts.rows) byStatus[c.status] = c.n;
  res.json({ items: rows.rows.map(shapeReport), total: total.n, page, pageSize, counts: byStatus });
});

adminReportsRouter.post("/:id/:decision", handle, async (req, res) => {
  await decideReport(req, req.params.id, req.params.decision);
  res.status(204).end();
});
