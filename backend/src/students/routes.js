/**
 * /students/*  Suggestions, modules and friends. Contract: header of src/services/studentsService.js.
 *
 * "My modules" = the student's strong modules (profile) then their favorite modules (settings), without duplicates.
 * Suggestions are ranked here with the same score as rankSuggestions() in the frontend, so only the best
 * SUGGESTIONS_LIMIT candidates are sent (the frontend ranks them again, which keeps the same order).
 */
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requireVerified } from "../auth/middleware.js";

export const studentsRouter = Router();

const SUGGESTIONS_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Approved students only: admins have no profile, modules or friends.
studentsRouter.use(requireAuth, requireVerified, (req, res, next) => {
  if (req.user.role !== "student") throw new HttpError(403, "STUDENTS_ONLY", "This is for students only.");
  next();
});

/**
 * A student's modules (strong first, then favorites), one row per module, as a subquery.
 * `userId` is SQL ("$1" or "u.id"), always one of the fixed strings in this file, never user input.
 */
const MODULES_OF = (userId) => `
  select module_id, min(rank) as rank from (
    select module_id, position as rank from user_strong_modules where user_id = ${userId}
    union all
    select module_id, 100 + position from user_favorite_modules where user_id = ${userId}
  ) x group by module_id`;

/** Average rating (1 decimal) and count, for the student `u`. */
const RATING = `
  cross join lateral (
    select round(avg(value), 1) as rating, count(*)::int as rating_count from student_ratings where rated_id = u.id
  ) r`;

/** GET /students/me/modules → [{ code, name, publishedSessions }]. publishedSessions = approved sessions not over yet. */
studentsRouter.get("/me/modules", async (req, res) => {
  const { rows } = await query(
    `select m.code, m.name,
            (select count(*)::int from study_sessions s
              where s.module_id = m.id and s.status = 'approved' and s.ends_at > now()) as published_sessions
       from (${MODULES_OF("$1")}) mine
       join modules m on m.id = mine.module_id
      where m.is_active
      order by mine.rank`,
    [req.user.id],
  );
  res.json(rows.map((r) => ({ code: r.code, name: r.name, publishedSessions: r.published_sessions })));
});

/**
 * GET /students/me/suggestions
 * → [{ id, fullName, major, level, rating, ratingCount, verified, avatarUrl, modules: [code], friendStatus }]
 *
 * Who is suggested: approved, active students with a profile, other than me, with no connection row with me
 * (friends, pending either way, or declined: a new request would be refused), whose profile is public, and
 * who would accept a friend request from me (settings.friend_requests, same rule as send_connection_request()).
 * Score (same as rankSuggestions): 10 per shared module, +4 same major, +2 same level, + rating / 5.
 */
studentsRouter.get("/me/suggestions", async (req, res) => {
  const { rows } = await query(
    `with me as (select department_id, level from user_profiles where user_id = $1),
          my_modules as (${MODULES_OF("$1")})
     select u.public_id, u.full_name, d.name as major, p.level, r.rating, r.rating_count, mods.codes, mods.shared
       from users u
       join user_profiles p on p.user_id = u.id
       join departments d on d.id = p.department_id
       left join user_settings st on st.user_id = u.id
       cross join lateral (
         select coalesce(array_agg(m.code order by theirs.rank), '{}') as codes,
                count(*) filter (where theirs.module_id in (select module_id from my_modules))::int as shared
           from (${MODULES_OF("u.id")}) theirs
           join modules m on m.id = theirs.module_id and m.is_active
       ) mods
       ${RATING}
      where u.id <> $1
        and u.role = 'student' and u.status = 'active' and u.verification_status = 'approved' and u.deleted_at is null
        and coalesce(st.profile_visibility, 'everyone') = 'everyone'
        and case coalesce(st.friend_requests, 'everyone')
              when 'nobody' then false
              when 'sameMajor' then p.department_id = (select department_id from me)
              else true
            end
        and not exists (
              select 1 from connections c
               where least(c.requester_id, c.addressee_id) = least($1::bigint, u.id)
                 and greatest(c.requester_id, c.addressee_id) = greatest($1::bigint, u.id))
      order by mods.shared * 10
             + case when p.department_id = (select department_id from me) then 4 else 0 end
             + case when p.level = (select level from me) then 2 else 0 end
             + coalesce(r.rating, 0) / 5 desc,
               r.rating_count desc, u.id
      limit ${SUGGESTIONS_LIMIT}`,
    [req.user.id],
  );
  res.json(
    rows.map((r) => ({
      id: r.public_id,
      fullName: r.full_name,
      major: r.major,
      level: r.level,
      rating: Number(r.rating ?? 0),
      ratingCount: r.rating_count,
      verified: true, // only approved students are suggested
      avatarUrl: null, // avatars are not served by the API yet
      modules: r.codes,
      friendStatus: "none",
    })),
  );
});

/** GET /students/me/friends → [{ id, fullName, major, level, rating, ratingCount, verified, avatarUrl }], by name. */
studentsRouter.get("/me/friends", async (req, res) => {
  const { rows } = await query(
    `select u.public_id, u.full_name, d.name as major, p.level, r.rating, r.rating_count,
            u.verification_status = 'approved' as verified
       from connections c
       join users u on u.id = case when c.requester_id = $1 then c.addressee_id else c.requester_id end
       left join user_profiles p on p.user_id = u.id
       left join departments d on d.id = p.department_id
       ${RATING}
      where (c.requester_id = $1 or c.addressee_id = $1) and c.status = 'accepted'
        and u.status = 'active' and u.deleted_at is null
      order by u.full_name, u.id`,
    [req.user.id],
  );
  res.json(
    rows.map((r) => ({
      id: r.public_id,
      fullName: r.full_name,
      major: r.major,
      level: r.level,
      rating: Number(r.rating ?? 0),
      ratingCount: r.rating_count,
      verified: r.verified,
      avatarUrl: null,
    })),
  );
});

const FRIEND_ERRORS = {
  CANNOT_CONNECT_TO_SELF: [400, "You can't send a friend request to yourself."],
  FRIEND_REQUESTS_NOT_ALLOWED: [403, "This student doesn't accept friend requests from you."],
  CONNECTION_ALREADY_EXISTS: [409, "You're already friends, or a friend request between you already exists."],
};

// Each request notifies someone: limit how many a student can send.
const friendRequestLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user.id}`,
  handler: (req, res) =>
    res.status(429).json({ code: "RATE_LIMITED", message: "You sent many friend requests. Please wait a moment." }),
});

/**
 * POST /students/:id/friend-requests → 204. `id` = the student's public id.
 * If that student had already sent me a request, it is accepted instead (send_connection_request() in 002_functions.sql),
 * which also applies their friend_requests privacy setting and notifies them.
 */
studentsRouter.post("/:id/friend-requests", friendRequestLimit, async (req, res) => {
  const target =
    UUID.test(req.params.id) &&
    (await queryOne(
      `select id from users
        where public_id = $1 and role = 'student' and status = 'active'
          and verification_status = 'approved' and deleted_at is null`,
      [req.params.id],
    ));
  if (!target) throw new HttpError(404, "STUDENT_NOT_FOUND", "This student does not exist.");

  try {
    await query(`select send_connection_request($1, $2)`, [req.user.id, target.id]);
  } catch (err) {
    const known = String(err.code).startsWith("TW") && FRIEND_ERRORS[err.message];
    if (known) throw new HttpError(known[0], err.message, known[1]);
    throw err;
  }
  res.status(204).end();
});
