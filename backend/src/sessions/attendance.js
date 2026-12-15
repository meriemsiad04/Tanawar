/**
 * /students/me/attendance and /students/me/hosted-sessions (both on the student's profile).
 *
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

/**
 * GET /students/me/hosted-sessions: the sessions the signed-in student hosts, for the profile's "Hosted sessions"
 * tabs (contract: getHostedSessions in src/services/profileService.js).
 *   → [{ id, title, module, level, startsAt, durationMin, mode, location, seats, booked, status, awaitingApproval }]
 * status: "live" (running now), "scheduled" (not started), "completed" (over) or "cancelled".
 * The profile shows live and scheduled ones under "Upcoming", the rest under "Past".
 * Left out: rejected sessions, and pending ones whose time passed without approval (they never took place).
 * Order: upcoming soonest first, then past ones latest first.
 */
export async function getHostedSessions(userId) {
  const { rows } = await query(
    `select s.public_id, s.title, m.name as module, s.level, s.starts_at, s.ends_at, s.mode, l.name as location, s.seats,
            s.status = 'pending' as awaiting_approval,
            (select count(*)::int from session_members sm where sm.session_id = s.id) as booked,
            case
              when s.status = 'cancelled' then 'cancelled'
              when s.status = 'completed' or s.ends_at <= now() then 'completed'
              when s.starts_at <= now() then 'live'
              else 'scheduled'
            end as display_status
       from study_sessions s
       join modules m on m.id = s.module_id
       left join locations l on l.id = s.location_id
      where s.host_id = $1
        and s.status <> 'rejected'
        and not (s.status = 'pending' and s.ends_at <= now())
      order by s.ends_at <= now() or s.status = 'cancelled',
               case when s.ends_at > now() and s.status <> 'cancelled' then s.starts_at end,
               s.starts_at desc`,
    [userId],
  );
  return rows.map((s) => ({
    id: s.public_id,
    title: s.title,
    module: s.module,
    level: s.level,
    startsAt: s.starts_at.toISOString(),
    durationMin: Math.round((s.ends_at - s.starts_at) / 60_000),
    mode: s.mode,
    location: s.location,
    seats: s.seats,
    booked: s.booked,
    status: s.display_status,
    awaitingApproval: s.awaiting_approval,
  }));
}

attendanceRouter.get("/me/hosted-sessions", requireAuth, requireVerified, async (req, res) => {
  res.json(await getHostedSessions(req.user.id));
});
