/**
 * Announcements. Contract: docs/announcements-feedback.md.
 *   Admin  /admin/announcements   list, create, edit, publish, unpublish, delete   (announcements.view / .manage)
 *   Student GET /announcements    what the signed-in student may see now (published, not expired, their audience)
 *
 * A published announcement is live until `expires_at`: nothing has to run to expire it, the student query checks the time.
 * Audience: every student, or a faculty and/or levels (a student must match both when both are set).
 */
import { Router } from "express";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission, requireStudent, requireVerified } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { audit } from "./audit.js";
import { MAX_PAGE_SIZE, invalid, likePattern, oneOf, positive, uuidParam, whereBuilder } from "./listing.js";

export const adminAnnouncementsRouter = Router();
export const studentAnnouncementsRouter = Router();

const canView = [requireAuth, requirePermission("announcements.view")];
const canManage = [requireAuth, requirePermission("announcements.manage")];

export const CATEGORIES = ["general", "academic", "event", "maintenance", "resources"];
export const PRIORITIES = ["normal", "important", "urgent"];
export const LEVELS = ["L1", "L2", "L3", "M1", "M2", "ING1", "ING2", "ING3", "ING4", "ING5"];
const STATES = ["draft", "live", "expired", "unpublished"];
const STUDENT_FEED_LIMIT = 20;

/** draft | live | expired | unpublished: "expired" is a published one whose time is up. */
const STATE = `case when a.status = 'published' and a.expires_at is not null and a.expires_at <= now() then 'expired'
                    when a.status = 'published' then 'live' else a.status::text end`;

/** Students an announcement reaches today (active, not deleted); a student without a profile only matches "everyone". */
const REACH = `(select count(*)::int from users u
                 left join user_profiles p on p.user_id = u.id
                 left join departments d on d.id = p.department_id
                where u.role = 'student' and u.deleted_at is null and u.status = 'active'
                  and (a.audience_faculty_id is null or d.faculty_id = a.audience_faculty_id)
                  and (cardinality(a.audience_levels) = 0 or p.level = any(a.audience_levels)))`;

const COLUMNS = `a.public_id as id, a.title, a.body, a.category, a.priority, ${STATE} as state,
  a.audience_faculty_id as "facultyId", f.name as faculty, a.audience_levels::text[] as levels,
  a.published_at as "publishedAt", a.expires_at as "expiresAt", a.created_at as "createdAt", a.updated_at as "updatedAt",
  cb.full_name as "createdBy"`;
const FROM = `from announcements a
  left join faculties f on f.id = a.audience_faculty_id
  left join users cb on cb.id = a.created_by`;

const shape = (r) => ({
  id: r.id,
  title: r.title,
  body: r.body,
  category: r.category,
  priority: r.priority,
  state: r.state,
  audience: { facultyId: r.facultyId, faculty: r.faculty, levels: r.levels },
  publishedAt: r.publishedAt,
  expiresAt: r.expiresAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  createdBy: r.createdBy,
  ...(r.reach !== undefined && { reach: r.reach }),
});

/** The cleaned fields of a create / edit request, or throws 422 { fields }. `partial`: only the fields that were sent. */
async function readFields(body, { partial }) {
  const b = body && typeof body === "object" ? body : {};
  const has = (k) => !partial || b[k] !== undefined;
  const bad = {};
  const out = {};

  if (has("title")) {
    out.title = text(b.title).trim().replace(/\s+/g, " ");
    if (out.title.length < 3 || out.title.length > 120) bad.title = "Use 3 to 120 characters.";
  }
  if (has("body")) {
    out.body = text(b.body).trim();
    if (!out.body || out.body.length > 2000) bad.body = "Write a message of up to 2000 characters.";
  }
  if (has("category")) {
    if (!CATEGORIES.includes(b.category)) bad.category = "Choose a category.";
    else out.category = b.category;
  }
  if (has("priority")) {
    if (!PRIORITIES.includes(b.priority)) bad.priority = "Choose a priority.";
    else out.priority = b.priority;
  }
  if (has("audience")) {
    const a = b.audience && typeof b.audience === "object" ? b.audience : {};
    const levels = Array.isArray(a.levels) ? [...new Set(a.levels)] : [];
    const facultyId = a.facultyId ?? null;
    if (levels.some((l) => !LEVELS.includes(l))) bad.audience = "Unknown level.";
    else if (facultyId !== null && !(Number.isInteger(facultyId) && (await queryOne("select 1 from faculties where id = $1", [facultyId])))) {
      bad.audience = "Unknown faculty.";
    } else {
      out.facultyId = facultyId;
      out.levels = LEVELS.filter((l) => levels.includes(l));
    }
  }
  if (has("expiresAt")) {
    if (b.expiresAt === null || b.expiresAt === "" || b.expiresAt === undefined) out.expiresAt = null;
    else {
      const t = typeof b.expiresAt === "string" ? new Date(b.expiresAt) : null;
      if (!t || Number.isNaN(t.getTime())) bad.expiresAt = "Enter a valid date and time.";
      else out.expiresAt = t;
    }
  }
  if (Object.keys(bad).length) throw invalid(bad);
  return out;
}

const futureOnly = (expiresAt) => {
  if (expiresAt && expiresAt.getTime() <= Date.now() + 60_000) {
    throw invalid({ expiresAt: "The expiration must be in the future." });
  }
};

const target = (row) => ({ type: "announcement", id: row.public_id, label: row.title });

/* ───────────────────────────── admin ───────────────────────────── */

adminAnnouncementsRouter.get("/", canView, async (req, res) => {
  const w = whereBuilder();
  const q = likePattern(req.query.q);
  if (q) w.add("(a.title ilike ? or a.body ilike ?)", q);
  const state = oneOf(req, "state", STATES);
  const category = oneOf(req, "category", CATEGORIES);
  const priority = oneOf(req, "priority", PRIORITIES);
  if (category) w.add("a.category::text = ?", category);
  if (priority) w.add("a.priority::text = ?", priority);
  // Counts per state ignore the state filter itself, so the tabs keep showing every total.
  const countsWhere = w.sql();
  const countsParams = [...w.params];
  if (state) w.add(`${STATE} = ?`, state);

  const page = positive(req.query.page, 1);
  const pageSize = Math.min(positive(req.query.pageSize, 20), MAX_PAGE_SIZE);
  const [rows, total, counts, faculties] = await Promise.all([
    query(
      `select ${COLUMNS}, ${REACH} as reach ${FROM} ${w.sql()}
        order by a.created_at desc, a.id desc limit $${w.params.length + 1} offset $${w.params.length + 2}`,
      [...w.params, pageSize, (page - 1) * pageSize],
    ),
    queryOne(`select count(*)::int as n ${FROM} ${w.sql()}`, w.params),
    query(`select ${STATE} as state, count(*)::int as n ${FROM} ${countsWhere} group by 1`, countsParams),
    // For the audience picker: the editor needs the faculties without also needing the academics permission.
    query(`select id::int as id, name from faculties where is_active order by name`),
  ]);
  const byState = Object.fromEntries(STATES.map((s) => [s, 0]));
  for (const c of counts.rows) byState[c.state] = c.n;
  res.json({ items: rows.rows.map(shape), total: total.n, page, pageSize, counts: byState, facets: { faculties: faculties.rows, levels: LEVELS } });
});

adminAnnouncementsRouter.post("/", canManage, async (req, res) => {
  const v = await readFields(req.body, { partial: false });
  const publish = req.body?.publish === true;
  futureOnly(v.expiresAt);
  const id = await transaction(async (db) => {
    const { rows } = await db.query(
      `insert into announcements (title, body, category, priority, audience_faculty_id, audience_levels, expires_at,
                                  status, published_at, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6::study_level[], $7, $8::announcement_status, case when $8 = 'published' then now() end, $9, $9)
       returning public_id, title`,
      [v.title, v.body, v.category, v.priority, v.facultyId, v.levels, v.expiresAt, publish ? "published" : "draft", req.user.id],
    );
    await audit(db, req.user, {
      action: publish ? "announcement_published" : "announcement_created",
      category: "announcements",
      target: target(rows[0]),
    });
    return rows[0].public_id;
  });
  res.status(201).json(shape(await one(id)));
});

adminAnnouncementsRouter.patch("/:id", canManage, async (req, res) => {
  const id = uuidParam(req, "Announcement");
  const v = await readFields(req.body, { partial: true });
  if (!Object.keys(v).length) throw invalid({ title: "Nothing to change." });
  const updated = await transaction(async (db) => {
    const { rows } = await db.query(`select *, audience_levels::text[] as levels from announcements where public_id = $1 for update`, [id]);
    const cur = rows[0];
    if (!cur) throw new HttpError(404, "NOT_FOUND", "Announcement not found.");
    // An expiry that isn't being changed may already be in the past (an expired announcement being edited).
    if ("expiresAt" in v && v.expiresAt?.getTime() !== cur.expires_at?.getTime()) futureOnly(v.expiresAt);

    const next = {
      title: v.title ?? cur.title,
      body: v.body ?? cur.body,
      category: v.category ?? cur.category,
      priority: v.priority ?? cur.priority,
      facultyId: "facultyId" in v ? v.facultyId : cur.audience_faculty_id,
      levels: v.levels ?? cur.levels,
      expiresAt: "expiresAt" in v ? v.expiresAt : cur.expires_at,
    };
    const changes = [];
    const diff = (field, label, from, to) => from !== to && changes.push({ field, label, from, to });
    diff("title", "Title", cur.title, next.title);
    if (cur.body !== next.body) changes.push({ field: "body", label: "Message", from: "previous text", to: "new text" });
    diff("category", "Category", cur.category, next.category);
    diff("priority", "Priority", cur.priority, next.priority);
    const facultyName = async (fid) => (fid === null ? "All faculties" : (await db.query("select name from faculties where id = $1", [fid])).rows[0]?.name);
    if (cur.audience_faculty_id !== next.facultyId) {
      diff("faculty", "Faculty", await facultyName(cur.audience_faculty_id), await facultyName(next.facultyId));
    }
    diff("levels", "Levels", cur.levels.join(", ") || "All levels", next.levels.join(", ") || "All levels");
    diff("expiresAt", "Expires", cur.expires_at?.toISOString() ?? "Never", next.expiresAt?.toISOString() ?? "Never");
    if (!changes.length) return cur;

    await db.query(
      `update announcements set title = $2, body = $3, category = $4, priority = $5, audience_faculty_id = $6,
              audience_levels = $7::study_level[], expires_at = $8, updated_by = $9, updated_at = now()
        where id = $1`,
      [cur.id, next.title, next.body, next.category, next.priority, next.facultyId, next.levels, next.expiresAt, req.user.id],
    );
    await audit(db, req.user, { action: "announcement_updated", category: "announcements", target: target(cur), changes });
    return cur;
  });
  res.json(shape(await one(updated.public_id)));
});

/** Publish (draft or unpublished -> published, visible now) and unpublish (published -> unpublished). */
async function transition(req, res, { to, from, action }) {
  const id = uuidParam(req, "Announcement");
  await transaction(async (db) => {
    const { rows } = await db.query(`select * from announcements where public_id = $1 for update`, [id]);
    const cur = rows[0];
    if (!cur) throw new HttpError(404, "NOT_FOUND", "Announcement not found.");
    if (!from.includes(cur.status)) throw new HttpError(409, "INVALID_TRANSITION", `This announcement is already ${cur.status}.`);
    if (to === "published") futureOnly(cur.expires_at);
    await db.query(
      `update announcements set status = $2::announcement_status,
              published_at = case when $2 = 'published' then now() else published_at end,
              updated_by = $3, updated_at = now() where id = $1`,
      [cur.id, to, req.user.id],
    );
    await audit(db, req.user, { action, category: "announcements", target: target(cur) });
  });
  res.json(shape(await one(id)));
}
adminAnnouncementsRouter.post("/:id/publish", canManage, (req, res) =>
  transition(req, res, { to: "published", from: ["draft", "unpublished"], action: "announcement_published" }));
adminAnnouncementsRouter.post("/:id/unpublish", canManage, (req, res) =>
  transition(req, res, { to: "unpublished", from: ["published"], action: "announcement_unpublished" }));

adminAnnouncementsRouter.delete("/:id", canManage, async (req, res) => {
  const id = uuidParam(req, "Announcement");
  await transaction(async (db) => {
    const { rows } = await db.query(`delete from announcements where public_id = $1 returning public_id, title`, [id]);
    if (!rows[0]) throw new HttpError(404, "NOT_FOUND", "Announcement not found.");
    await audit(db, req.user, { action: "announcement_deleted", category: "announcements", target: target(rows[0]) });
  });
  res.status(204).end();
});

async function one(id) {
  const row = await queryOne(`select ${COLUMNS}, ${REACH} as reach ${FROM} where a.public_id = $1`, [id]);
  if (!row) throw new HttpError(404, "NOT_FOUND", "Announcement not found.");
  return row;
}

/* ───────────────────────────── students ───────────────────────────── */

/** Urgent first, then newest. Only what is published, not expired, and meant for this student. */
studentAnnouncementsRouter.get("/", requireAuth, requireStudent, requireVerified, async (req, res) => {
  const { rows } = await query(
    `select a.public_id as id, a.title, a.body, a.category, a.priority, a.published_at as "publishedAt", a.expires_at as "expiresAt"
       from announcements a
      where a.status = 'published' and (a.expires_at is null or a.expires_at > now())
        and (a.audience_faculty_id is null
             or a.audience_faculty_id = (select d.faculty_id from user_profiles p join departments d on d.id = p.department_id where p.user_id = $1))
        and (cardinality(a.audience_levels) = 0
             or (select p.level from user_profiles p where p.user_id = $1) = any(a.audience_levels))
      order by a.priority desc, a.published_at desc, a.id desc limit ${STUDENT_FEED_LIMIT}`,
    [req.user.id],
  );
  res.json(rows);
});
