/** /sessions/*  Contract: header of src/services/sessionsService.js and docs/session-management.md. */
import { Router } from "express";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { listResources, resourcesRouter } from "./resources.js";
import { displayStatus, findSession, listVisibleSessions, publicSession } from "./sessions.js";
import { validateNewSession, validateSessionEdit } from "./validate.js";
import { FRIENDS_OF, MODULES_OF } from "../students/fragments.js";
import { recommendSessions } from "./recommend.js";

export const sessionsRouter = Router();

// Every session route is for signed-in, approved students (and admins).
sessionsRouter.use(requireAuth, requireVerified);

/** GET /sessions: every session this student may see (see listVisibleSessions). */
sessionsRouter.get("/", async (req, res) => {
  const rows = await listVisibleSessions(req.user.id);
  res.json(rows.map((s) => publicSession(s, req.user.id)));
});

/**
 * GET /sessions/for-you: the "For you" page. The sessions the student may see that are still open (approved and not
 * over), ranked by recommendSessions() (recommend.js): their own sessions left out, each with reasons[] and score.
 * → [same fields as GET /sessions + { reasons, score }], best first.
 * Students only: an admin has no modules, level or friends (403 STUDENTS_ONLY, like /students/me/suggestions).
 * Declared before GET /:id, otherwise "for-you" would be read as a session id.
 */
sessionsRouter.get("/for-you", async (req, res) => {
  if (req.user.role !== "student") throw new HttpError(403, "STUDENTS_ONLY", "This is for students only.");

  const open = (await listVisibleSessions(req.user.id)).filter((s) => ["approved", "active"].includes(displayStatus(s)));
  const sessions = open.map((s) => publicSession(s, req.user.id));
  const hostIds = [...new Set(sessions.map((s) => s.host.id))];

  // What the ranking needs to know about the student, in one query. $2 = the hosts of these sessions.
  const me = await queryOne(
    `select p.level,
            array(select m.name from (${MODULES_OF("$1")}) mine join modules m on m.id = mine.module_id
                   order by mine.rank) as modules,
            array(select f_user.public_id::text from (${FRIENDS_OF("$1")}) f join users f_user on f_user.id = f.friend_id)
              as friend_ids,
            array(select h.public_id::text from users h
                   where h.public_id = any($2::uuid[]) and h.id <> $1
                     and exists (select 1 from (${MODULES_OF("h.id")}) theirs
                                  where theirs.module_id in (select module_id from (${MODULES_OF("$1")}) mine2)))
              as shared_host_ids
       from users me left join user_profiles p on p.user_id = me.id
      where me.id = $1`,
    [req.user.id, hostIds],
  );

  res.json(
    recommendSessions(sessions, {
      modules: me.modules,
      level: me.level ?? "",
      friendIds: me.friend_ids,
      sharedHostIds: me.shared_host_ids,
    }),
  );
});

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

/** GET /sessions/:id/participants: who joined, for the host, first to join first. → [{ id, name, major, level, joinedAt }] */
sessionsRouter.get("/:id/participants", async (req, res) => {
  const session = await hostedSession(req);
  const { rows } = await query(
    `select u.public_id, u.full_name, d.name as major, p.level, sm.joined_at
       from session_members sm
       join users u on u.id = sm.user_id
       left join user_profiles p on p.user_id = u.id
       left join departments d on d.id = p.department_id
      where sm.session_id = $1
      order by sm.joined_at`,
    [session.id],
  );
  res.json(rows.map((r) => ({ id: r.public_id, name: r.full_name, major: r.major, level: r.level, joinedAt: r.joined_at.toISOString() })));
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

// ----- Joining (task 3): public sessions are joined at once, private ones through a join request the host answers. -----

/**
 * Clear messages for the errors the database functions and the seats trigger raise (002_functions.sql).
 * Session full / not open come from the session_members trigger, so they are caught on every way in.
 */
const JOIN_ERRORS = {
  SESSION_FULL: [409, "This session is full."],
  SESSION_NOT_OPEN: [409, "This session is not open for joining (not approved yet, over or cancelled)."],
  ALREADY_JOINED: [409, "You already joined this session."],
  HOST_CANNOT_JOIN: [400, "You host this session, so you are already in it."],
  SESSION_IS_PRIVATE: [403, "This session is private: send a join request to the host."],
  SESSION_IS_PUBLIC: [400, "This session is public: join it directly."],
  REQUEST_ALREADY_PENDING: [409, "You already asked to join this session. Wait for the host's answer."],
  JOIN_REQUEST_NOT_PENDING: [409, "This join request was already answered or cancelled."],
  JOIN_REQUEST_NOT_FOUND: [404, "This join request does not exist."],
  NOT_SESSION_HOST: [403, "Only the host of this session can do this."],
};

/** Runs a database call and turns its TWxxx errors into the messages above. */
async function friendly(promise) {
  try {
    return await promise;
  } catch (err) {
    const known = String(err.code).startsWith("TW") && JOIN_ERRORS[err.message];
    if (known) throw new HttpError(known[0], err.message, known[1]);
    throw err;
  }
}

/** The session in the URL, whoever hosts it. 404 if it does not exist. */
async function anySession(req) {
  const session = UUID.test(req.params.id) ? await findSession(req.params.id, req.user.id) : null;
  if (!session) throw new HttpError(404, "SESSION_NOT_FOUND", "This session does not exist.");
  return session;
}

const isHost = (session, req) => String(session.host_id) === String(req.user.id);
const joinError = (code) => new HttpError(JOIN_ERRORS[code][0], code, JOIN_ERRORS[code][1]);

/**
 * GET /sessions/join-requests: pending requests on the live sessions the signed-in student hosts, oldest first.
 * → [{ id, sessionId, sessionTitle, message, at, student: { id, fullName, major, level, avatarUrl } }]
 */
sessionsRouter.get("/join-requests", async (req, res) => {
  const { rows } = await query(
    `select jr.id, jr.message, jr.created_at, s.public_id as session_id, s.title,
            u.public_id as student_id, u.full_name, d.name as major, p.level
       from join_requests jr
       join study_sessions s on s.id = jr.session_id
       join users u on u.id = jr.user_id
       left join user_profiles p on p.user_id = u.id
       left join departments d on d.id = p.department_id
      where s.host_id = $1 and jr.status = 'pending'
        and s.status in ('pending', 'approved') and s.ends_at > now()
      order by jr.created_at`,
    [req.user.id],
  );
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      sessionId: r.session_id,
      sessionTitle: r.title,
      message: r.message,
      at: r.created_at.toISOString(),
      student: { id: r.student_id, fullName: r.full_name, major: r.major, level: r.level, avatarUrl: null },
    })),
  );
});

/** POST /sessions/:id/join: join a public session. The student is in at once (no approval). → 204 */
sessionsRouter.post("/:id/join", async (req, res) => {
  const session = await anySession(req);
  if (isHost(session, req)) throw joinError("HOST_CANNOT_JOIN");
  if (session.visibility === "private") throw joinError("SESSION_IS_PRIVATE");
  // Seats, session status and the student's account are checked by the session_members trigger.
  await friendly(query(`select join_session($1, $2)`, [session.id, req.user.id]));
  res.status(204).end();
});

/**
 * POST /sessions/:id/leave: the student leaves a session they joined. → 204 (also if they were not in it).
 * A session that is over or cancelled keeps its participants: they count on the students' profiles.
 */
sessionsRouter.post("/:id/leave", async (req, res) => {
  const session = await anySession(req);
  if (isHost(session, req))
    throw new HttpError(400, "HOST_CANNOT_LEAVE", "You host this session: delete it instead of leaving.");
  if (session.is_member) {
    assertNotClosed(session);
    await query(`select leave_session($1, $2)`, [session.id, req.user.id]);
  }
  res.status(204).end();
});

/** POST /sessions/:id/join-requests { message? }: ask to join a private session. The host gets a notification. → 204 */
sessionsRouter.post("/:id/join-requests", async (req, res) => {
  const session = await anySession(req);
  if (isHost(session, req)) throw joinError("HOST_CANNOT_JOIN");
  if (session.visibility === "public") throw joinError("SESSION_IS_PUBLIC");
  if (session.is_member) throw joinError("ALREADY_JOINED");
  // A full session takes no new requests (task 4). It opens again by itself when a participant leaves or is removed.
  // Sessions that are not open get their own message from request_to_join(), so only open ones are checked here.
  const open = ["approved", "active"].includes(displayStatus(session));
  if (open && session.joined >= session.seats) throw joinError("SESSION_FULL");

  const raw = req.body?.message;
  if (raw != null && typeof raw !== "string")
    throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields: { message: "Write a short text message." } });
  const message = raw?.trim() || null;
  if (message && message.length > 500)
    throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields: { message: "500 characters at most." } });

  await friendly(query(`select request_to_join($1, $2, $3)`, [session.id, req.user.id, message]));
  res.status(204).end();
});

/** DELETE /sessions/:id/join-requests: the student cancels their pending request. → 204 */
sessionsRouter.delete("/:id/join-requests", async (req, res) => {
  const session = await anySession(req);
  if (!session.is_pending) throw new HttpError(409, "JOIN_REQUEST_NOT_PENDING", "You have no pending request for this session.");
  await friendly(query(`select cancel_join_request($1, $2)`, [session.id, req.user.id]));
  // The host's "new request" notification is no longer something to act on.
  await query(
    `update notifications n set read_at = now()
       from join_requests jr
      where n.join_request_id = jr.id and n.type = 'join_request_received' and n.read_at is null
        and jr.session_id = $1 and jr.user_id = $2 and jr.status = 'cancelled'`,
    [session.id, req.user.id],
  );
  res.status(204).end();
});

/**
 * GET /sessions/:id: the classroom, with its resources. For the host and the participants only.
 * A pending or rejected session exists only for its host; a cancelled one has no classroom any more.
 * Declared after GET /join-requests, so that path is not taken for a session id.
 */
sessionsRouter.get("/:id", async (req, res) => {
  const session = await anySession(req);
  const host = isHost(session, req);
  if (!host) {
    if (["pending", "rejected"].includes(session.status))
      throw new HttpError(404, "SESSION_NOT_FOUND", "This session does not exist.");
    if (!session.is_member) throw new HttpError(403, "NOT_A_PARTICIPANT", "Join this session to enter its classroom.");
  }
  if (session.status === "cancelled") throw new HttpError(409, "SESSION_NOT_OPEN", "This session was cancelled.");
  res.json({ ...publicSession(session, req.user.id), resources: await listResources(session, req.user.id) });
});

sessionsRouter.use("/:id/resources", resourcesRouter);

/** /join-requests/:id/approve|decline: the host answers a request (id from GET /sessions/join-requests). */
export const joinRequestsRouter = Router();
joinRequestsRouter.use(requireAuth, requireVerified);

/** The join request in the URL, if the signed-in student hosts its session. 404 / 403 otherwise. */
async function hostedRequest(req) {
  const request = /^\d{1,18}$/.test(req.params.id)
    ? await queryOne(
        `select jr.id, s.host_id from join_requests jr join study_sessions s on s.id = jr.session_id where jr.id = $1`,
        [req.params.id],
      )
    : null;
  if (!request) throw joinError("JOIN_REQUEST_NOT_FOUND");
  if (String(request.host_id) !== String(req.user.id)) throw joinError("NOT_SESSION_HOST");
  return request;
}

/** POST /join-requests/:id/approve: the student becomes a participant and is notified. Full session → 409 SESSION_FULL. → 204 */
joinRequestsRouter.post("/:id/approve", async (req, res) => {
  const request = await hostedRequest(req);
  // All or nothing (one database function): if the session is full, the request stays pending.
  await friendly(query(`select accept_join_request($1, $2)`, [request.id, req.user.id]));
  res.status(204).end();
});

/** POST /join-requests/:id/decline: the request is rejected and the student is notified. → 204 */
joinRequestsRouter.post("/:id/decline", async (req, res) => {
  const request = await hostedRequest(req);
  await friendly(query(`select reject_join_request($1, $2)`, [request.id, req.user.id]));
  res.status(204).end();
});
