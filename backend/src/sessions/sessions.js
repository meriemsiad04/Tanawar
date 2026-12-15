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
  // An instant session has started by definition: the database clock that set its start may be a few ms ahead of ours.
  if (s.type === "instant" || now >= s.starts_at) return "active";
  return "approved";
}

// One session row with its module, location, host and participant count. $1 is always the viewer's user id.
const SESSION_SELECT = `
  select s.*, m.name as module_name, l.name as location_name,
         h.public_id as host_public_id, h.full_name as host_name, h.verification_status as host_verification,
         (select round(avg(r.value), 1)::float from student_ratings r where r.rated_id = s.host_id) as host_rating,
         (select count(*)::int from session_members sm where sm.session_id = s.id) as joined,
         exists (select 1 from session_members sm where sm.session_id = s.id and sm.user_id = $1) as is_member,
         exists (select 1 from join_requests jr where jr.session_id = s.id and jr.user_id = $1 and jr.status = 'pending') as is_pending
    from study_sessions s
    join modules m on m.id = s.module_id
    join users h on h.id = s.host_id
    left join locations l on l.id = s.location_id`;

/** The session with this public id, whoever may see it (the routes decide). `viewerId` decides myStatus. */
export const findSession = (publicId, viewerId) => queryOne(`${SESSION_SELECT} where s.public_id = $2`, [viewerId, publicId]);

const LIST_LIMIT = 500;

/**
 * What this student may see in lists (docs/session-management.md, "Visibility"): approved and completed sessions are
 * shown to students of the host's field of study (same department), plus the host and the participants.
 * Sessions an admin created are shown to every student. Pending and rejected ones belong to their host, cancelled ones stay visible to the participants (a host who
 * deletes a session no longer sees it). Upcoming and running ones first (soonest first), then ended ones (latest first).
 */
export async function listVisibleSessions(viewerId) {
  const { rows } = await query(
    `${SESSION_SELECT}
      where (s.status in ('approved', 'completed')
             and (s.host_id = $1
                  or exists (select 1 from session_members sm where sm.session_id = s.id and sm.user_id = $1)
                  or h.role = 'admin' -- an admin's session is for every student
                  or exists (select 1 from user_profiles hp
                               join user_profiles vp on vp.department_id = hp.department_id
                              where hp.user_id = s.host_id and vp.user_id = $1)))
         or (s.status in ('pending', 'rejected') and s.host_id = $1)
         or (s.status = 'cancelled' and exists (select 1 from session_members sm where sm.session_id = s.id and sm.user_id = $1))
      order by (s.ends_at <= now()),
               case when s.ends_at > now() then s.starts_at end,
               s.starts_at desc, s.id
      limit ${LIST_LIMIT}`,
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

export const publicSession = (s, viewerId) => sessionFields(s, myStatus(s, viewerId));

function sessionFields(s, relation) {
  // A private session's meeting link is only for the people the host let in.
  const hideLink = s.visibility === "private" && relation !== "host" && relation !== "joined";
  return {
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
    meetingLink: hideLink ? null : s.meeting_url,
    location: s.location_name,
    visibility: s.visibility,
    host: { id: s.host_public_id, name: s.host_name, rating: s.host_rating, verified: s.host_verification === "approved" },
    myStatus: relation,
    status: displayStatus(s),
    removed: false,
    statusReason: s.rejection_reason,
    createdAt: s.created_at.toISOString(),
  };
}
