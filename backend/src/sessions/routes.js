/** /sessions/*  Contract: header of src/services/sessionsService.js and docs/session-management.md. */
import { Router } from "express";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { findSession, publicSession } from "./sessions.js";
import { validateNewSession, validateSessionEdit } from "./validate.js";

export const sessionsRouter = Router();

// Every session route is for signed-in, approved students (and admins).
sessionsRouter.use(requireAuth, requireVerified);

/** POST /sessions: the signed-in student creates a session and becomes its host. */
sessionsRouter.post("/", async (req, res) => {
  const input = validateNewSession(req.body ?? {});

  // The form sends names; the table stores ids. Unknown names are field errors, like the other checks.
  const fields = {};
  const module = await queryOne(
    `select m.id from modules m join module_levels ml on ml.module_id = m.id
      where m.name = $1 and ml.level = $2 and m.is_active`,
    [input.module, input.level],
  );
  if (!module) fields.module = "This module is not taught at this level.";
  const location = input.location
    ? await queryOne(`select id from locations where name = $1 and is_active`, [input.location])
    : null;
  if (input.location && !location) fields.location = "Choose a location from the list.";
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

  let created;
  try {
    // status is not sent: the insert trigger sets it (instant => approved, scheduled => pending or approved).
    created = await queryOne(
      `insert into study_sessions
         (host_id, module_id, level, type, visibility, title, description, mode, meeting_url, location_id, starts_at, ends_at, seats)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       returning public_id`,
      [
        req.user.id, module.id, input.level, input.type, input.visibility, input.title, input.description,
        input.mode, input.meetingLink, location?.id ?? null, input.startsAt, input.endsAt, input.seats,
      ],
    );
  } catch (err) {
    // study_sessions_host_no_overlap_ex: the host already has a session at that time.
    if (err.code === "23P01")
      throw new HttpError(409, "SESSION_OVERLAP", "You already host a session at that time.");
    throw err;
  }

  const session = await findSession(created.public_id, req.user.id);
  res.status(201).json(publicSession(session, req.user.id));
});

// ----- Host actions: only the student who created the session can do these. -----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const closedError = () => new HttpError(409, "SESSION_IS_CLOSED", "This session is over or cancelled, so it can't be changed.");

/** The session in the URL, if the signed-in student is its host. 404 if it does not exist, 403 if someone else hosts it. */
async function hostedSession(req) {
  const session = UUID.test(req.params.id) ? await findSession(req.params.id, req.user.id) : null;
  if (!session) throw new HttpError(404, "SESSION_NOT_FOUND", "This session does not exist.");
  if (String(session.host_id) !== String(req.user.id))
    throw new HttpError(403, "NOT_SESSION_HOST", "Only the host of this session can do this.");
  return session;
}

/** Cancelled, rejected, completed or already ended sessions cannot be changed any more. */
function assertNotClosed(session, now = new Date()) {
  if (!["pending", "approved"].includes(session.status) || session.ends_at <= now) throw closedError();
}

/** PATCH /sessions/:id: the host edits the session. Only the fields sent change. → the updated session. */
sessionsRouter.patch("/:id", async (req, res) => {
  const session = await hostedSession(req);
  assertNotClosed(session);
  const changes = validateSessionEdit(req.body ?? {}, session);

  const fields = {};
  let locationId;
  if (changes.location) {
    locationId = (await queryOne(`select id from locations where name = $1 and is_active`, [changes.location]))?.id;
    if (!locationId) fields.location = "Choose a location from the list.";
  }
  // The database also refuses this (SEATS_BELOW_PARTICIPANTS), but a field message is clearer for the form.
  if (changes.seats !== undefined && changes.seats < session.joined)
    fields.seats = `${session.joined} students already joined: remove some participants first.`;
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

  // A public session has no join requests: answer the pending ones before opening it to everyone.
  if (changes.visibility === "public" && session.visibility === "private") {
    const pending = await queryOne(`select 1 from join_requests where session_id = $1 and status = 'pending' limit 1`, [session.id]);
    if (pending)
      throw new HttpError(409, "PENDING_JOIN_REQUESTS", "Accept or decline the pending join requests before making this session public.");
  }

  // Table column for each change (meetingLink -> meeting_url, location name -> location_id).
  const columns = {
    title: changes.title,
    description: changes.description,
    seats: changes.seats,
    visibility: changes.visibility,
    mode: changes.mode,
    meeting_url: changes.meetingLink,
    location_id: changes.location === undefined ? undefined : changes.location === null ? null : locationId,
    starts_at: changes.startsAt,
    ends_at: changes.endsAt,
  };
  const set = Object.entries(columns).filter(([, value]) => value !== undefined);
  if (set.length) {
    let updated;
    try {
      // host_id and status are checked again here, in case the session was cancelled in the meantime.
      updated = await queryOne(
        `update study_sessions set ${set.map(([column], i) => `${column} = $${i + 3}`).join(", ")}
          where id = $1 and host_id = $2 and status in ('pending', 'approved')
         returning id`,
        [session.id, req.user.id, ...set.map(([, value]) => value)],
      );
    } catch (err) {
      if (err.code === "23P01") throw new HttpError(409, "SESSION_OVERLAP", "You already host a session at that time.");
      throw err;
    }
    if (!updated) throw closedError();
  }

  res.json(publicSession(await findSession(session.public_id, req.user.id), req.user.id));
});

/**
 * DELETE /sessions/:id: the host deletes (cancels) the session. → 204
 * Nothing is erased (docs/session-management.md, "no hard delete"): the status becomes "cancelled", pending join
 * requests are cancelled and participants get a "session_cancelled" notification (cancel_session() in 002_functions.sql).
 */
sessionsRouter.delete("/:id", async (req, res) => {
  const session = await hostedSession(req);
  assertNotClosed(session);
  await query(`select cancel_session($1, $2)`, [session.id, req.user.id]);
  res.status(204).end();
});

/** GET /sessions/:id/participants: who joined, for the host. → [{ id, name, joinedAt }] */
sessionsRouter.get("/:id/participants", async (req, res) => {
  const session = await hostedSession(req);
  const { rows } = await query(
    `select u.public_id, u.full_name, sm.joined_at
       from session_members sm join users u on u.id = sm.user_id
      where sm.session_id = $1
      order by sm.joined_at`,
    [session.id],
  );
  res.json(rows.map((r) => ({ id: r.public_id, name: r.full_name, joinedAt: r.joined_at.toISOString() })));
});

/** DELETE /sessions/:id/participants/:userId: the host removes a participant (userId = the student's public id). → 204 */
sessionsRouter.delete("/:id/participants/:userId", async (req, res) => {
  const session = await hostedSession(req);
  assertNotClosed(session);
  const removed =
    UUID.test(req.params.userId) &&
    (await queryOne(
      `delete from session_members sm using users u
        where sm.session_id = $1 and sm.user_id = u.id and u.public_id = $2
       returning sm.user_id`,
      [session.id, req.params.userId],
    ));
  if (!removed) throw new HttpError(404, "PARTICIPANT_NOT_FOUND", "This student is not in your session.");
  res.status(204).end();
});
