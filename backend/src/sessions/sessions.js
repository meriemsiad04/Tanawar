/** Reading sessions, and the session object the frontend expects (header of src/services/sessionsService.js). */
import { query, queryOne } from "../db.js";

/**
 * What the student sees as the status. Stored: pending | approved | rejected | cancelled | completed.
 * An approved session whose start time has passed is shown as "active" until it ends, then "completed"
 * (the server stores it as completed within 5 minutes: completion.js).
 */
export function displayStatus(s, now = new Date()) {
  if (s.status !== "approved") return s.status;
  if (now >= s.ends_at) return "completed";
  if (now >= s.starts_at) return "active";
  return "approved";
}

// One session row with its module, location, host (name, rating) and participant count. $1 is the viewer's id (myStatus).
const SESSION_SELECT = `
  select s.*, m.name as module_name, l.name as location_name,
         h.public_id as host_public_id, h.full_name as host_name, h.verification_status = 'approved' as host_verified,
         (select round(avg(r.value), 1)::float from student_ratings r where r.rated_id = s.host_id) as host_rating,
         (select count(*)::int from session_members sm where sm.session_id = s.id) as joined,
         exists (select 1 from session_members sm where sm.session_id = s.id and sm.user_id = $1) as is_member,
         exists (select 1 from join_requests jr where jr.session_id = s.id and jr.user_id = $1 and jr.status = 'pending') as is_pending
    from study_sessions s
    join modules m on m.id = s.module_id
    join users h on h.id = s.host_id
    left join locations l on l.id = s.location_id`;

/** One session by its public id. `viewerId` decides myStatus. */
export const findSession = (publicId, viewerId) => queryOne(`${SESSION_SELECT} where s.public_id = $2`, [viewerId, publicId]);

/**
 * GET /sessions: what the signed-in student may see, soonest first (docs/session-management.md, moderation):
 * approved and completed sessions are listed to everyone; pending and rejected ones only to their host;
 * cancelled ones to their host and participants. Sessions that ended more than 30 days ago are left out,
 * except the student's own (hosted or joined).
 */
export async function listSessions(viewerId) {
  const { rows } = await query(
    `${SESSION_SELECT}
      where (s.status in ('approved', 'completed')
             or s.host_id = $1
             or (s.status = 'cancelled' and exists (select 1 from session_members sm where sm.session_id = s.id and sm.user_id = $1)))
        and (s.ends_at > now() - interval '30 days'
             or s.host_id = $1
             or exists (select 1 from session_members sm where sm.session_id = s.id and sm.user_id = $1))
      order by s.starts_at, s.id`,
    [viewerId],
  );
  return rows;
}

function myStatus(s, viewerId) {
  if (String(s.host_id) === String(viewerId)) return "host";
  if (s.is_member) return "joined";
  if (s.is_pending) return "pending";
  return "none";
}

export const publicSession = (s, viewerId) => ({
  id: s.public_id, // never the internal numeric id
  type: s.type,
  title: s.title,
  description: s.description,
  module: s.module_name,
  level: s.level,
  startsAt: s.starts_at.toISOString(),
  durationMin: Math.round((s.ends_at - s.starts_at) / 60_000),
  seats: s.seats,
  joined: s.joined,
  full: s.joined >= s.seats, // closed to new joins and join requests until someone leaves or is removed
  seatsLeft: Math.max(0, s.seats - s.joined),
  mode: s.mode,
  meetingLink: s.meeting_url,
  location: s.location_name,
  visibility: s.visibility,
  host: { id: s.host_public_id, name: s.host_name, rating: s.host_rating, verified: s.host_verified },
  myStatus: myStatus(s, viewerId),
  status: displayStatus(s),
  removed: false,
  statusReason: s.rejection_reason,
  createdAt: s.created_at.toISOString(),
});
