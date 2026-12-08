/**
 * Feedback: what students tell the team (feedback, suggestions, bug reports) and what the team answers.
 * Contract: docs/announcements-feedback.md.
 *   Student  POST /feedback, GET /feedback/mine
 *   Admin    /admin/feedback  list + filters, one submission, reply, change status   (feedback.view / feedback.respond)
 *
 * Replies are append-only. The student sees "TANAWAR team", never the operator's name.
 */
import { Router } from "express";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission, requireStudent, requireVerified } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { audit } from "./audit.js";
import { MAX_PAGE_SIZE, invalid, likePattern, oneOf, positive, uuidParam, whereBuilder } from "./listing.js";

export const adminFeedbackRouter = Router();
export const studentFeedbackRouter = Router();

const canView = [requireAuth, requirePermission("feedback.view")];
const canRespond = [requireAuth, requirePermission("feedback.respond")];

export const TYPES = ["feedback", "suggestion", "bug"];
export const STATUSES = ["new", "in_progress", "resolved", "closed"];
const PERIODS = ["1", "7", "30", "90"];
/** Per student, in any 24 hours: enough for real use, too few to flood the inbox. */
const DAILY_LIMIT = 5;
const MINE_LIMIT = 50;

/* ───────────────────────────── students ───────────────────────────── */

const mine = [requireAuth, requireStudent, requireVerified];

studentFeedbackRouter.post("/", mine, async (req, res) => {
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const type = b.type;
  const subject = text(b.subject).trim().replace(/\s+/g, " ");
  const message = text(b.message).trim();
  const bad = {};
  if (!TYPES.includes(type)) bad.type = "Choose what you are sending.";
  if (subject.length < 3 || subject.length > 120) bad.subject = "Use 3 to 120 characters.";
  if (message.length < 10 || message.length > 2000) bad.message = "Use 10 to 2000 characters.";
  if (Object.keys(bad).length) throw invalid(bad);

  const row = await transaction(async (db) => {
    // Serialise one student's submissions so two tabs can't both slip under the limit.
    await db.query("select pg_advisory_xact_lock(hashtextextended('feedback:' || $1::text, 0))", [req.user.id]);
    const { n } = (await db.query(
      "select count(*)::int as n from feedback where user_id = $1 and created_at > now() - interval '24 hours'",
      [req.user.id],
    )).rows[0];
    if (n >= DAILY_LIMIT) {
      throw new HttpError(429, "RATE_LIMITED", `You can send ${DAILY_LIMIT} messages per day. Please try again tomorrow.`);
    }
    return (await db.query(
      `insert into feedback (user_id, type, subject, message) values ($1, $2, $3, $4)
       returning public_id as id, type, subject, message, status, created_at as "createdAt", updated_at as "updatedAt"`,
      [req.user.id, type, subject, message],
    )).rows[0];
  });
  res.status(201).json({ ...row, responses: [] });
});

studentFeedbackRouter.get("/mine", mine, async (req, res) => {
  const { rows } = await query(
    `select f.public_id as id, f.type, f.subject, f.message, f.status, f.created_at as "createdAt", f.updated_at as "updatedAt",
            coalesce((select json_agg(json_build_object('message', r.message, 'createdAt', r.created_at) order by r.created_at, r.id)
                        from feedback_responses r where r.feedback_id = f.id), '[]') as responses
       from feedback f where f.user_id = $1 order by f.created_at desc, f.id desc limit ${MINE_LIMIT}`,
    [req.user.id],
  );
  res.json(rows);
});

/* ───────────────────────────── admin ───────────────────────────── */

const FROM = `from feedback f
  join users u on u.id = f.user_id
  left join user_profiles p on p.user_id = u.id
  left join departments d on d.id = p.department_id
  left join faculties fa on fa.id = d.faculty_id`;

const COLUMNS = `f.public_id as id, f.type, f.subject, f.message, f.status, f.created_at as "createdAt", f.updated_at as "updatedAt",
  (select count(*)::int from feedback_responses r where r.feedback_id = f.id) as "responseCount",
  u.public_id as "authorId", u.full_name as "authorName", u.matricule, p.level::text as level, fa.name as faculty`;

const shape = (r) => ({
  id: r.id,
  type: r.type,
  subject: r.subject,
  message: r.message,
  status: r.status,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  responseCount: r.responseCount,
  author: { id: r.authorId, name: r.authorName, matricule: r.matricule, level: r.level, faculty: r.faculty },
});

adminFeedbackRouter.get("/", canView, async (req, res) => {
  const w = whereBuilder();
  const q = likePattern(req.query.q);
  if (q) w.add("(f.subject ilike ? or f.message ilike ? or u.full_name ilike ? or u.matricule ilike ?)", q);
  const type = oneOf(req, "type", TYPES);
  const status = oneOf(req, "status", STATUSES);
  const period = oneOf(req, "period", PERIODS);
  if (type) w.add("f.type::text = ?", type);
  if (period) w.add("f.created_at >= now() - make_interval(days => ?::int)", period);
  const countsWhere = w.sql();
  const countsParams = [...w.params];
  if (status) w.add("f.status::text = ?", status);

  const page = positive(req.query.page, 1);
  const pageSize = Math.min(positive(req.query.pageSize, 20), MAX_PAGE_SIZE);
  const [rows, total, counts] = await Promise.all([
    query(
      `select ${COLUMNS} ${FROM} ${w.sql()} order by f.created_at desc, f.id desc
        limit $${w.params.length + 1} offset $${w.params.length + 2}`,
      [...w.params, pageSize, (page - 1) * pageSize],
    ),
    queryOne(`select count(*)::int as n ${FROM} ${w.sql()}`, w.params),
    query(`select f.status::text as status, count(*)::int as n ${FROM} ${countsWhere} group by 1`, countsParams),
  ]);
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const c of counts.rows) byStatus[c.status] = c.n;
  res.json({ items: rows.rows.map(shape), total: total.n, page, pageSize, counts: byStatus });
});

async function detail(id, db = { query }) {
  const { rows } = await db.query(`select ${COLUMNS} ${FROM} where f.public_id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, "NOT_FOUND", "Feedback not found.");
  const responses = await db.query(
    `select r.id::text as id, r.message, r.author_name as "authorName", r.created_at as "createdAt"
       from feedback_responses r join feedback f on f.id = r.feedback_id where f.public_id = $1 order by r.created_at, r.id`,
    [id],
  );
  return { ...shape(rows[0]), responses: responses.rows };
}

adminFeedbackRouter.get("/:id", canView, async (req, res) => {
  res.json(await detail(uuidParam(req, "Feedback")));
});

const target = (row) => ({ type: "feedback", id: row.public_id, label: row.subject });

async function lockFeedback(db, id) {
  const cur = (await db.query("select * from feedback where public_id = $1 for update", [id])).rows[0];
  if (!cur) throw new HttpError(404, "NOT_FOUND", "Feedback not found.");
  return cur;
}

const readStatus = (value) => {
  if (!STATUSES.includes(value)) throw invalid({ status: "Choose a status." });
  return value;
};

adminFeedbackRouter.patch("/:id", canRespond, async (req, res) => {
  const id = uuidParam(req, "Feedback");
  const status = readStatus(req.body?.status);
  await transaction(async (db) => {
    const cur = await lockFeedback(db, id);
    if (cur.status === status) return;
    await db.query("update feedback set status = $2, updated_at = now() where id = $1", [cur.id, status]);
    await audit(db, req.user, {
      action: "feedback_status_changed", category: "feedback", target: target(cur),
      changes: [{ field: "status", label: "Status", from: cur.status, to: status }],
    });
  });
  res.json(await detail(id));
});

/** A reply. A "new" submission moves to "in progress"; `status` (optional) sets any other status in the same step. */
adminFeedbackRouter.post("/:id/responses", canRespond, async (req, res) => {
  const id = uuidParam(req, "Feedback");
  const message = text(req.body?.message).trim();
  if (!message || message.length > 2000) throw invalid({ message: "Write a reply of up to 2000 characters." });
  const requested = req.body?.status === undefined ? null : readStatus(req.body.status);
  await transaction(async (db) => {
    const cur = await lockFeedback(db, id);
    const status = requested ?? (cur.status === "new" ? "in_progress" : cur.status);
    await db.query("insert into feedback_responses (feedback_id, author_id, author_name, message) values ($1, $2, $3, $4)", [
      cur.id, req.user.id, req.user.full_name, message,
    ]);
    await db.query("update feedback set status = $2, updated_at = now() where id = $1", [cur.id, status]);
    await audit(db, req.user, {
      action: "feedback_responded", category: "feedback", target: target(cur),
      changes: status !== cur.status ? [{ field: "status", label: "Status", from: cur.status, to: status }] : null,
    });
  });
  res.status(201).json(await detail(id));
});
