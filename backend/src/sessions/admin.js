/**
 * /admin/sessions: the directory, session details and the approval queue.
 * Contract: header of src/services/adminSessionsService.js and docs/session-management.md.
 *
 *   GET  /admin/sessions                → { items, total, page, pageSize, facets, reportsAvailable }
 *   GET  /admin/sessions/:id            → one session with its host, participants, resources, join requests, history
 *   POST /admin/sessions/:id/approve    → 204   pending scheduled session whose start time has not passed
 *   POST /admin/sessions/:id/reject     { reason? } → 204   pending scheduled session
 *
 * An admin manages every session without having to approve it (approval only exists while
 * platform_settings.require_session_approval is on):
 *   POST   /admin/sessions                         the CreateSessionModal body → 201 the session (detail shape). The admin is
 *                                                  the host and the session is published at once, never queued for review.
 *   PATCH  /admin/sessions/:id                     the host's edit fields → the session (detail shape). Pending or approved
 *                                                  sessions that haven't ended; the status is left as it is.
 *   POST   /admin/sessions/:id/cancel              { reason } → 204   delete: the session is called off (no hard delete),
 *                                                  the host and participants are notified
 *   DELETE /admin/sessions/:id/participants/:userId → 204   takes a student out of the session
 * Not built yet: remove, internal notes, reports (the lists the server can't provide are null).
 */
import { Router } from "express";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAdmin, requireAuth, requirePermission } from "../auth/middleware.js";
import { publicResource } from "./resources.js";
import { SESSION_MODES, SESSION_TYPES, SESSION_VISIBILITIES, STUDY_LEVELS, validateNewSession } from "./validate.js";
import { insertSession, resolveReferences, saveSessionEdit } from "./edit.js";
import { TIME_ZONE } from "./attendance.js";
import { decideReport, reportsForSession } from "../moderation/reports.js";
import { text } from "../auth/validate.js";
import { audit } from "../admin/audit.js";

export const adminSessionsRouter = Router();
adminSessionsRouter.use(requireAuth, requireAdmin);
const view = requirePermission("sessions.view");
const moderate = requirePermission("sessions.moderate");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ["pending", "approved", "active", "completed", "cancelled", "rejected"];
const DEFAULT_REJECTION = "No reason was given.";
const REASON_MIN = 10;

// The status an admin sees (displayStatus in sessions.js, but in SQL so it can be filtered).
const DISPLAY_STATUS = `case
  when s.status = 'approved' and s.ends_at <= now() then 'completed'
  when s.status = 'approved' and s.starts_at <= now() then 'active'
  else s.status::text end`;

const FROM = `
  from study_sessions s
  join modules m on m.id = s.module_id
  join users h on h.id = s.host_id`;

const SELECT = `
  select s.*, ${DISPLAY_STATUS} as display_status, m.name as module_name,
         h.public_id as host_public_id, h.full_name as host_name, h.matricule as host_matricule,
         (select count(*)::int from session_members sm where sm.session_id = s.id) as joined,
         (select count(*)::int from reports rr where rr.session_id = s.id and rr.status = 'open') as open_reports`;

const summary = (s) => ({
  id: s.public_id,
  title: s.title,
  description: s.description,
  type: s.type,
  visibility: s.visibility,
  module: s.module_name,
  level: s.level,
  startsAt: s.starts_at.toISOString(),
  durationMin: Math.round((s.ends_at - s.starts_at) / 60_000),
  seats: s.seats,
  participantCount: s.joined,
  mode: s.mode,
  createdAt: s.created_at.toISOString(),
  status: s.display_status,
  removed: false,
  openReports: s.open_reports ?? 0,
  host: { id: s.host_public_id, fullName: s.host_name, matricule: s.host_matricule, avatarUrl: null },
});

const SORTS = { startsAt: "s.starts_at", createdAt: "s.created_at", title: "lower(s.title)", participants: "joined" };

/** `%text%` for ILIKE, with the wildcards the admin typed taken literally. */
const like = (value) => `%${value.replace(/[\\%_]/g, "\\$&")}%`;

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The query string → { where, params, order, page, pageSize }. Unknown values → 400. */
function parseList(input) {
  const params = [];
  const where = [];
  const bad = (name) => new HttpError(400, "BAD_REQUEST", `Unknown value for "${name}".`);
  const value = (name) => {
    const v = input[name] ?? "";
    if (typeof v !== "string" || v.length > 200) throw bad(name);
    return v.trim();
  };
  const add = (sql, v) => where.push(sql.replaceAll("?", `$${params.push(v)}`));
  const exact = (name, allowed, column) => {
    const v = value(name);
    if (!v) return;
    if (!allowed.includes(v)) throw bad(name);
    add(`${column} = ?`, v);
  };

  const q = value("q");
  if (q) add(`(s.title ilike ? or s.description ilike ? or m.name ilike ?)`, like(q));
  const host = value("host");
  if (host) add(`(h.full_name ilike ? or h.matricule ilike ?)`, like(host));
  const module = value("module");
  if (module) add(`m.name = ?`, module);
  exact("type", SESSION_TYPES, "s.type::text");
  exact("level", STUDY_LEVELS, "s.level::text");
  exact("visibility", SESSION_VISIBILITIES, "s.visibility::text");
  exact("mode", SESSION_MODES, "s.mode::text");
  exact("status", STATUSES, `(${DISPLAY_STATUS})`);
  for (const [name, operator] of [["from", ">="], ["to", "<="]]) {
    const v = value(name);
    if (!v) continue;
    if (!isDate(v)) throw bad(name);
    add(`(s.starts_at at time zone '${TIME_ZONE}')::date ${operator} ?::date`, v);
  }
  const reported = value("reported");
  if (reported && reported !== "true") throw bad("reported");
  if (reported) where.push("exists (select 1 from reports rr where rr.session_id = s.id and rr.status = 'open')");

  const sort = value("sort") || "startsAt";
  const order = value("order") || "desc";
  if (!SORTS[sort]) throw bad("sort");
  if (!["asc", "desc"].includes(order)) throw bad("order");
  const integer = (name, fallback, max) => {
    const v = value(name);
    if (!v) return fallback;
    if (!/^[1-9]\d{0,5}$/.test(v) || Number(v) > max) throw bad(name);
    return Number(v);
  };

  return {
    where: where.length ? `where ${where.join(" and ")}` : "",
    params,
    order: `order by ${SORTS[sort]} ${order}, lower(s.title), s.id`,
    page: integer("page", 1, 999_999),
    pageSize: integer("pageSize", 20, 100),
  };
}

adminSessionsRouter.get("/", view, async (req, res) => {
  const { where, params, order, page, pageSize } = parseList(req.query);
  const [rows, count, facets] = await Promise.all([
    query(`${SELECT} ${FROM} ${where} ${order} limit $${params.length + 1} offset $${params.length + 2}`, [
      ...params, pageSize, (page - 1) * pageSize,
    ]),
    queryOne(`select count(*)::int as total ${FROM} ${where}`, params),
    queryOne(
      `select coalesce(array_agg(distinct m.name), '{}') as modules,
              coalesce(array_agg(distinct s.level::text), '{}') as levels ${FROM}`,
    ),
  ]);
  res.json({
    items: rows.rows.map(summary),
    total: count.total,
    page,
    pageSize,
    facets: { modules: facets.modules, levels: facets.levels },
    reportsAvailable: true,
  });
});

/** The session in the URL, for the admin. 404 if it does not exist. */
async function findForAdmin(id) {
  const session = UUID.test(id)
    ? await queryOne(
        `${SELECT}, l.name as location_name, r.full_name as reviewer_name, p.level as host_level, d.name as host_department,
                h.status as host_account_status,
                (select count(*)::int from study_sessions x where x.host_id = s.host_id) as host_sessions,
                (select round(avg(v.value), 1)::float from student_ratings v where v.rated_id = s.host_id) as host_rating
           ${FROM}
           left join locations l on l.id = s.location_id
           left join users r on r.id = s.reviewed_by
           left join user_profiles p on p.user_id = h.id
           left join departments d on d.id = p.department_id
          where s.public_id = $1`,
        [id],
      )
    : null;
  if (!session) throw new HttpError(404, "SESSION_NOT_FOUND", "This session does not exist.");
  return session;
}

/** What happened to the session, from the columns that record it. */
function history(s) {
  const entry = (action, at, by, reason = null) => ({ id: `${action}-${s.public_id}`, action, at: at.toISOString(), by, reason });
  // A session that was reviewed was submitted; one published at once was not.
  const events = [entry(s.type === "scheduled" && (s.reviewed_at || s.status === "pending") ? "submitted" : "published", s.created_at, s.host_name)];
  if (s.reviewed_at) {
    const rejected = s.status === "rejected";
    events.push(entry(rejected ? "rejected" : "approved", s.reviewed_at, s.reviewer_name, rejected ? s.rejection_reason : null));
  }
  // An admin's cancellation keeps its reason in rejection_reason; the host's has none.
  if (s.cancelled_at)
    events.push(s.rejection_reason ? entry("cancelled", s.cancelled_at, null, s.rejection_reason) : entry("cancelled_by_host", s.cancelled_at, s.host_name));
  return events;
}

/** Internal notes, newest first; null (the dialog says "Not available yet") until migration 009 is applied. */
async function notesFor(sessionId) {
  try {
    const { rows } = await query(
      `select id::text as id, text, author_name as by, created_at as at from session_admin_notes
        where session_id = $1 order by created_at desc, id desc`,
      [sessionId],
    );
    return rows.map((n) => ({ ...n, at: n.at.toISOString() }));
  } catch (err) {
    if (err.code === "42P01") return null; // undefined_table
    throw err;
  }
}

/** The detail shape for one session (what GET /admin/sessions/:id answers). */
async function detail(s) {
  const [participants, resources, joinRequests] = await Promise.all([
    query(
      `select u.public_id, u.full_name, p.level, sm.joined_at
         from session_members sm join users u on u.id = sm.user_id
         left join user_profiles p on p.user_id = u.id
        where sm.session_id = $1 order by sm.joined_at`,
      [s.id],
    ),
    query(
      `select x.public_id, x.kind, x.title, x.url, x.created_at, u.full_name
         from resources x join users u on u.id = x.uploader_id
        where x.session_id = $1 order by x.created_at, x.id`,
      [s.id],
    ),
    query(
      `select jr.id, jr.status, jr.created_at, u.full_name, p.level, d.name as major
         from join_requests jr join users u on u.id = jr.user_id
         left join user_profiles p on p.user_id = u.id
         left join departments d on d.id = p.department_id
        where jr.session_id = $1 order by jr.created_at`,
      [s.id],
    ),
  ]);
  const base = summary(s);
  return {
    ...base,
    meetingLink: s.meeting_url,
    location: s.location_name,
    statusReason: s.rejection_reason,
    reviewedAt: s.reviewed_at?.toISOString() ?? null,
    reviewedBy: s.reviewer_name,
    host: {
      ...base.host,
      level: s.host_level,
      department: s.host_department,
      accountStatus: s.host_account_status,
      sessionsHosted: s.host_sessions,
      rating: s.host_rating,
    },
    participants: participants.rows.map((r) => ({ id: r.public_id, fullName: r.full_name, avatarUrl: null, level: r.level, joinedAt: r.joined_at.toISOString() })),
    resources: resources.rows.map((r) => ({ ...publicResource(r, s.public_id), uploadedBy: r.full_name, at: r.created_at.toISOString() })),
    joinRequests: joinRequests.rows.map((r) => ({
      id: String(r.id),
      status: r.status,
      at: r.created_at.toISOString(),
      student: { fullName: r.full_name, level: r.level, major: r.major },
    })),
    reports: await reportsForSession(s.id),
    history: history(s),
    notes: await notesFor(s.id),
  };
}

adminSessionsRouter.get("/:id", view, async (req, res) => res.json(await detail(await findForAdmin(req.params.id))));

/** review_session() changes the row only while it is still pending, so two admins can't both decide. */
async function review(req, res, approve, reason) {
  const session = await findForAdmin(req.params.id);
  const invalid = () => new HttpError(409, "INVALID_TRANSITION", "This session is not waiting for approval.");
  if (session.status !== "pending" || session.type !== "scheduled") throw invalid();
  if (approve && session.starts_at <= new Date())
    throw new HttpError(409, "SESSION_STARTED", "Its start time has passed, so it can only be rejected.");
  try {
    await query(`select review_session($1, $2, $3, $4)`, [session.id, req.user.id, approve, reason]);
  } catch (err) {
    if (err.message === "ALREADY_REVIEWED") throw invalid();
    throw err;
  }
  res.status(204).end();
}

adminSessionsRouter.post("/:id/approve", moderate, (req, res) => review(req, res, true, null));

adminSessionsRouter.post("/:id/reject", moderate, (req, res) => {
  const raw = req.body?.reason ?? "";
  if (typeof raw !== "string" || raw.trim().length > 500)
    throw new HttpError(422, "VALIDATION_ERROR", "500 characters at most.", { fields: { reason: "500 characters at most." } });
  // The table requires a reason on a rejected session; the form's is optional.
  return review(req, res, false, raw.trim() || DEFAULT_REJECTION);
});

// ----- The admin manages the session directly: create, edit, delete, take students out. -----

/** An admin creates a session and hosts it. Published at once (an admin is never reviewed), whatever the settings say. */
adminSessionsRouter.post("/", moderate, async (req, res) => {
  const input = validateNewSession(req.body ?? {});
  const references = await resolveReferences(input);
  const created = await insertSession(req.user.id, input, references);
  // The insert trigger queues a scheduled session while approval is required: an admin's goes straight out.
  await query(
    `update study_sessions set status = 'approved', reviewed_by = $2, reviewed_at = now() where id = $1 and status = 'pending'`,
    [created.id, req.user.id],
  );
  res.status(201).json(await detail(await findForAdmin(created.public_id)));
});

/** The admin edits any pending or approved session that hasn't ended: same fields and rules as the host. */
adminSessionsRouter.patch("/:id", moderate, async (req, res) => {
  const session = await findForAdmin(req.params.id);
  await saveSessionEdit(session, req.body, { mine: false });
  res.json(await detail(await findForAdmin(req.params.id)));
});

/**
 * Delete = cancel. Nothing is erased (docs/session-management.md, "no hard delete"): the session becomes "cancelled"
 * with the admin's reason, pending join requests are cancelled, and the host and every participant are notified.
 */
/** POST /admin/sessions/:id/notes { text } → the note { id, text, by, at }. Visible to operators only. Append-only. */
adminSessionsRouter.post("/:id/notes", moderate, async (req, res) => {
  const s = await findForAdmin(req.params.id);
  const body = text(req.body?.text).trim();
  if (!body || body.length > 2000) {
    throw new HttpError(422, "VALIDATION_ERROR", "Write a note of up to 2000 characters.", { fields: { text: "Write a note of up to 2000 characters." } });
  }
  const note = await transaction(async (db) => {
    const { rows } = await db.query(
      `insert into session_admin_notes (session_id, author_id, author_name, text) values ($1, $2, $3, $4)
       returning id::text as id, text, author_name as by, created_at as at`,
      [s.id, req.user.id, req.user.full_name, body],
    );
    await audit(db, req.user, { action: "note_added", category: "sessions", target: { type: "session", id: s.public_id, label: s.title } });
    return rows[0];
  });
  res.status(201).json({ ...note, at: note.at.toISOString() });
});

/** POST /admin/sessions/:id/reports/:reportId/resolve | dismiss { note? } → 204 (permission reports.handle). */
adminSessionsRouter.post("/:id/reports/:reportId/:decision", requirePermission("reports.handle"), async (req, res) => {
  const s = await findForAdmin(req.params.id);
  await decideReport(req, req.params.reportId, req.params.decision, { onlySessionId: s.id });
  res.status(204).end();
});

adminSessionsRouter.post("/:id/cancel", moderate, async (req, res) => {
  const reason = req.body?.reason;
  if (typeof reason !== "string" || reason.trim().length < REASON_MIN || reason.trim().length > 500) {
    const message = `Give a reason of ${REASON_MIN} to 500 characters.`;
    throw new HttpError(422, "VALIDATION_ERROR", message, { fields: { reason: message } });
  }
  const session = await findForAdmin(req.params.id);
  const cancelled = await transaction(async (client) => {
    const { rowCount } = await client.query(
      `update study_sessions set status = 'cancelled', rejection_reason = $2
        where id = $1 and status in ('pending', 'approved') and ends_at > now()`,
      [session.id, reason.trim()],
    );
    if (!rowCount) return false;
    await client.query(`update join_requests set status = 'cancelled' where session_id = $1 and status = 'pending'`, [session.id]);
    await client.query(
      `insert into notifications (recipient_id, type, actor_id, session_id)
       select recipient, 'session_cancelled', $2, $1
         from (select host_id as recipient from study_sessions where id = $1 and host_id <> $2
               union select user_id from session_members where session_id = $1) r`,
      [session.id, req.user.id],
    );
    return true;
  });
  if (!cancelled) throw new HttpError(409, "INVALID_TRANSITION", "This session is over or already cancelled.");
  res.status(204).end();
});

/** The admin takes a student (public id) out of a session that hasn't ended. */
adminSessionsRouter.delete("/:id/participants/:userId", moderate, async (req, res) => {
  const session = await findForAdmin(req.params.id);
  if (!["pending", "approved"].includes(session.status) || session.ends_at <= new Date())
    throw new HttpError(409, "SESSION_IS_CLOSED", "This session is over or cancelled, so its participants can't change.");
  const removed =
    UUID.test(req.params.userId) &&
    (await queryOne(
      `delete from session_members sm using users u
        where sm.session_id = $1 and sm.user_id = u.id and u.public_id = $2
       returning sm.user_id`,
      [session.id, req.params.userId],
    ));
  if (!removed) throw new HttpError(404, "PARTICIPANT_NOT_FOUND", "This student is not in the session.");
  res.status(204).end();
});
