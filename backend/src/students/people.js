/**
 * Other students: connections, public profiles and ratings (contract: header of src/services/studentsService.js).
 *
 *   GET  /students/me/friends       → [{ id, fullName, major, level, rating, verified, avatarUrl }]
 *   GET  /students/me/suggestions   → [{ id, fullName, major, level, rating, verified, avatarUrl, modules: [] , friendStatus }]
 *   POST /students/:id/friend-requests → 204
 *   GET  /students/:id              → profile + friendStatus ("none" | "pending" | "friends") + myRating + myComment
 *   GET  /students/:id/reviews      → { average, count, reviews: [{ id, rating, comment, author: { id, name }, createdAt }] }
 *   PUT  /students/:id/rating       body { value: 1–5, comment? } → { rating, ratingCount }
 *       Only accepted friends can rate each other (403 NOT_FRIENDS otherwise).
 *   GET  /students/:id/attendance?from=YYYY-MM-DD → [{ date, count, minutes }]
 *       Hidden (empty) unless the owner's activity_visibility allows the viewer.
 * `:id` is always users.public_id.
 */
import { Router } from "express";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { pool, query } from "../db.js";
import { HttpError } from "../http.js";
import { getAttendance } from "../sessions/attendance.js";
import { readAvatarUrl } from "./profile.js";

export const peopleRouter = Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVE = "u.role = 'student' and u.deleted_at is null and u.status = 'active' and u.verification_status = 'approved'";

const notFound = () => new HttpError(404, "STUDENT_NOT_FOUND", "Student not found.");

async function target(publicId) {
  if (!UUID.test(publicId)) throw notFound();
  const { rows } = await query(`select u.id from users u where u.public_id = $1 and ${LIVE}`, [publicId]);
  if (!rows[0]) throw notFound();
  return rows[0].id;
}

/** "none" | "pending" (either direction) | "friends". */
async function friendStatusOf(me, other) {
  const { rows } = await query(
    `select status from connections
      where least(requester_id, addressee_id) = least($1::bigint, $2::bigint)
        and greatest(requester_id, addressee_id) = greatest($1::bigint, $2::bigint)`,
    [me, other],
  );
  const s = rows[0]?.status;
  return s === "accepted" ? "friends" : s === "pending" ? "pending" : "none";
}

const card = async (r, extra = {}) => ({
  id: r.public_id,
  fullName: r.full_name,
  major: r.major,
  level: r.level,
  rating: Number(r.rating) || 0,
  verified: true,
  avatarUrl: await readAvatarUrl(r.avatar_key),
  ...extra,
});

const CARD_SQL = `select u.public_id, u.full_name, d.name as major, p.level, p.avatar_key,
                         (select round(avg(value), 1) from student_ratings where rated_id = u.id) as rating
                    from users u
                    join user_profiles p on p.user_id = u.id
                    join departments d on d.id = p.department_id`;

peopleRouter.get("/me/friends", requireAuth, requireVerified, async (req, res) => {
  const { rows } = await query(
    `${CARD_SQL}
      where ${LIVE}
        and exists (select 1 from connections c where c.status = 'accepted'
                     and ((c.requester_id = $1 and c.addressee_id = u.id) or (c.addressee_id = $1 and c.requester_id = u.id)))
      order by u.full_name`,
    [req.user.id],
  );
  res.json(await Promise.all(rows.map((r) => card(r))));
});

peopleRouter.get("/me/suggestions", requireAuth, requireVerified, async (req, res) => {
  const { rows } = await query(
    `${CARD_SQL}
      where ${LIVE} and u.id <> $1
        and not exists (select 1 from connections c
                         where (c.requester_id = $1 and c.addressee_id = u.id) or (c.addressee_id = $1 and c.requester_id = u.id))
      order by u.created_at desc
      limit 60`,
    [req.user.id],
  );
  res.json(await Promise.all(rows.map((r) => card(r, { modules: [], friendStatus: "none" }))));
});

peopleRouter.post("/:id/friend-requests", requireAuth, requireVerified, async (req, res) => {
  const otherId = await target(req.params.id);
  await pool.query("select send_connection_request($1, $2)", [req.user.id, otherId]);
  res.status(204).end();
});

peopleRouter.get("/:id/attendance", requireAuth, requireVerified, async (req, res) => {
  const otherId = await target(req.params.id);
  if (otherId !== req.user.id) {
    const { rows } = await query("select activity_visibility as v from user_settings where user_id = $1", [otherId]);
    const v = rows[0]?.v ?? "friends";
    if (v === "private" || (v === "friends" && (await friendStatusOf(req.user.id, otherId)) !== "friends")) return res.json([]);
  }
  const from = typeof req.query.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : undefined;
  const since = from ?? new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  res.json(await getAttendance(otherId, since));
});

peopleRouter.get("/:id/reviews", requireAuth, requireVerified, async (req, res) => {
  const otherId = await target(req.params.id);
  const { rows } = await query(
    `select r.value, r.comment, r.created_at, a.public_id, a.full_name
       from student_ratings r join users a on a.id = r.rater_id
      where r.rated_id = $1 order by r.updated_at desc limit 100`,
    [otherId],
  );
  const count = rows.length;
  res.json({
    average: count ? Math.round((rows.reduce((n, r) => n + r.value, 0) / count) * 10) / 10 : 0,
    count,
    reviews: rows.map((r) => ({
      id: `${r.public_id}`,
      rating: r.value,
      comment: r.comment ?? "",
      author: { id: r.public_id, name: r.full_name },
      createdAt: r.created_at.toISOString(),
    })),
  });
});

peopleRouter.put("/:id/rating", requireAuth, requireVerified, async (req, res) => {
  const otherId = await target(req.params.id);
  if (otherId === req.user.id) throw new HttpError(400, "CANNOT_RATE_SELF", "You can't rate yourself.");
  const value = Number(req.body?.value);
  const comment = text(req.body?.comment).trim();
  const fields = {};
  if (!Number.isInteger(value) || value < 1 || value > 5) fields.value = "Choose 1 to 5 stars.";
  if (comment.length > 500) fields.comment = "Keep your comment under 500 characters.";
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  if ((await friendStatusOf(req.user.id, otherId)) !== "friends") {
    throw new HttpError(403, "NOT_FRIENDS", "You can only rate students you are friends with.");
  }
  const { rows } = await query("select * from rate_student($1, $2, $3, $4)", [req.user.id, otherId, value, comment || null]);
  res.json({ rating: Number(rows[0].rating), ratingCount: Number(rows[0].rating_count) });
});

peopleRouter.get("/:id", requireAuth, requireVerified, async (req, res) => {
  const otherId = await target(req.params.id);
  const { rows } = await query(
    `select u.public_id, u.full_name, d.name as major, p.level, p.avatar_key, p.bio, f.name as faculty,
            (select round(avg(value), 1) from student_ratings where rated_id = u.id) as rating,
            (select count(*)::int from student_ratings where rated_id = u.id) as rating_count,
            (select count(*)::int from study_sessions s where s.host_id = u.id and (s.status = 'completed' or (s.status = 'approved' and s.ends_at <= now()))) as sessions_given,
            array(select m.name from user_strong_modules sm join modules m on m.id = sm.module_id where sm.user_id = u.id order by sm.position) as strong_modules,
            mine.value as my_rating, mine.comment as my_comment
       from users u
       join user_profiles p on p.user_id = u.id
       join departments d on d.id = p.department_id
       join faculties f on f.id = d.faculty_id
       left join student_ratings mine on mine.rater_id = $2 and mine.rated_id = u.id
      where u.id = $1`,
    [otherId, req.user.id],
  );
  if (!rows[0]) throw notFound();
  const r = rows[0];
  res.json(
    await card(r, {
      faculty: r.faculty,
      bio: r.bio ?? "",
      ratingCount: r.rating_count,
      sessionsGiven: r.sessions_given,
      strongModules: r.strong_modules,
      interests: [],
      friendStatus: otherId === req.user.id ? "self" : await friendStatusOf(req.user.id, otherId),
      myRating: r.my_rating ?? null,
      myComment: r.my_comment ?? "",
    }),
  );
});
