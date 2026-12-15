/**
 * /students/me/attendance: the sessions the signed-in student attended, per day, for the profile heatmap.
 * Contract: header of src/services/profileService.js and src/services/activityService.js (frontend):
 *   GET /students/me/attendance?from=YYYY-MM-DD → [{ date: "YYYY-MM-DD", count, minutes, sessions: [{ id, title }] }]
 *
 * A session counts once it has happened: the student is a participant (joined, or accepted for a private session)
 * and the session is completed (stored or because its end time has passed). Cancelled or rejected sessions never count.
 * The host's own sessions are not attendance (the frontend counts hosted sessions separately).
 * minutes = time spent: from the start, or from when the student joined if that was later, until the end.
 * The day is the session's start date in Algeria's time zone.
 */
import { Router } from "express";
import { query } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requireVerified } from "../auth/middleware.js";

export const TIME_ZONE = "Africa/Algiers";

export const attendanceRouter = Router();

/** `from` (YYYY-MM-DD), default one year ago. */
function parseFrom(value, now = new Date()) {
  if (value === undefined || value === "") {
    const d = new Date(now);
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    return d.toISOString().slice(0, 10);
  }
  const ok = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
  if (!ok) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields: { from: "Use a date like 2026-01-31." } });
  return value;
}

export async function getAttendance(userId, from) {
  const { rows } = await query(
    `select to_char((s.starts_at at time zone $3)::date, 'YYYY-MM-DD') as date,
            count(*)::int as count,
            sum(round(extract(epoch from s.ends_at - greatest(s.starts_at, sm.joined_at)) / 60))::int as minutes,
            json_agg(json_build_object('id', s.public_id, 'title', s.title) order by s.starts_at) as sessions
       from session_members sm
       join study_sessions s on s.id = sm.session_id
      where sm.user_id = $1
        and (s.status = 'completed' or (s.status = 'approved' and s.ends_at <= now()))
        and (s.starts_at at time zone $3)::date >= $2::date
      group by 1
      order by 1`,
    [userId, from, TIME_ZONE],
  );
  return rows;
}

attendanceRouter.get("/me/attendance", requireAuth, requireVerified, async (req, res) => {
  res.json(await getAttendance(req.user.id, parseFrom(req.query.from)));
});
