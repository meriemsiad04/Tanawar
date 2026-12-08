/** /study-rooms/*  Contract: docs/study-with-me.md (student side of Study With Me). */
import { Router } from "express";
import { requireAuth, requireStudent, requireVerified } from "../auth/middleware.js";
import { queryOne, withTransaction } from "../db.js";
import { HttpError } from "../http.js";
import {
  ROOM_SELECT, findListedRoom, getMyStudyStats, getRoomDetail, listStudyRooms, roomNotFound, roomSummary, serverTime,
} from "./rooms.js";
import { validateNewStudyRoom } from "./validate.js";

export const studyRoomsRouter = Router();

// Every Study With Me route is for signed-in, approved students (rule 7):
//  - no or invalid token            -> 401 UNAUTHENTICATED       (requireAuth)
//  - suspended / banned account     -> 403 ACCOUNT_SUSPENDED | ACCOUNT_BANNED (requireAuth)
//  - admin                          -> 403 FORBIDDEN             (requireStudent: admins use /admin/study-rooms)
//  - pending / rejected student     -> 403 VERIFICATION_PENDING | VERIFICATION_REJECTED (requireVerified)
studyRoomsRouter.use(requireAuth, requireStudent, requireVerified);

// Reads run in one read-only transaction: one snapshot and one now() for the whole response.
const read = (fn) => withTransaction(fn, { readOnly: true });

// Each transaction's now() is fixed when it starts. When two requests of the same student cross (two tabs, double
// click), the one that started first can try to close the sitting the other just opened, with a time before its
// joined_at: the table refuses it (check constraints below). Trying again in a NEW transaction gets a later now(),
// so it succeeds. Only these two constraints are retried; every rule is still enforced by the database.
const CLOCK_RACE_CONSTRAINTS = new Set(["study_sittings_left_ck", "study_sittings_heartbeat_ck"]);
const CLOCK_RACE_ATTEMPTS = 3;
async function withClockRetry(fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withTransaction(fn);
    } catch (err) {
      const clockRace = err.code === "23514" && CLOCK_RACE_CONSTRAINTS.has(err.constraint);
      if (!clockRace || attempt === CLOCK_RACE_ATTEMPTS) throw err;
    }
  }
}

// Room ids in URLs are public_id uuids. Anything else cannot be a room: 404 without querying.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const roomIdParam = (req) => {
  if (!UUID.test(req.params.id)) throw roomNotFound();
  return req.params.id;
};

/** GET /study-rooms -> { serverTime, myActiveRoomId, rooms: [RoomSummary] } */
studyRoomsRouter.get("/", async (req, res) => {
  res.json(await read((db) => listStudyRooms(db, req.user.id)));
});

/**
 * POST /study-rooms { title, module, description? } -> 201 { serverTime, room: RoomSummary }.
 * Does not join: the client joins next. The limit of rooms per student per 24 h is enforced by the
 * study_rooms insert trigger (it locks the student's row, so simultaneous creates are counted one by one).
 */
studyRoomsRouter.post("/", async (req, res) => {
  const input = validateNewStudyRoom(req.body ?? {});

  // The form sends the module's name; the table stores its id. Unknown names are a field error, like the other checks.
  const module = await queryOne(`select id from modules where name = $1 and is_active`, [input.module]);
  if (!module)
    throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", {
      fields: { module: "Choose a module from the list." },
    });

  let result;
  try {
    result = await withTransaction(async (db) => {
      const { rows } = await db.query(
        `insert into study_rooms (title, module_id, description, created_by) values ($1, $2, $3, $4) returning id`,
        [input.title, module.id, input.description, req.user.id],
      );
      const room = (await db.query(`${ROOM_SELECT} where r.id = $1`, [rows[0].id])).rows[0];
      return { serverTime: await serverTime(db), room: roomSummary(room, []) }; // brand new: nobody has studied yet
    });
  } catch (err) {
    // The trigger only says ROOM_LIMIT; the frontend shows the server's message for this code, so make it readable.
    if (err.code === "TW429" && err.message === "ROOM_LIMIT") {
      const { max_study_rooms_per_day: limit } = await queryOne(`select max_study_rooms_per_day from platform_settings`);
      throw new HttpError(429, "ROOM_LIMIT", `You can open up to ${limit} rooms a day. Join an existing one instead.`);
    }
    throw err;
  }
  res.status(201).json(result);
});

/** GET /study-rooms/me/stats -> MyStudyStats. Declared BEFORE /:id, otherwise "me" would be read as a room id. */
studyRoomsRouter.get("/me/stats", async (req, res) => {
  res.json(await read((db) => getMyStudyStats(db, req.user.id)));
});

/** GET /study-rooms/:id -> RoomDetail { serverTime, room, participants, me }  (404 ROOM_NOT_FOUND) */
studyRoomsRouter.get("/:id", async (req, res) => {
  const id = roomIdParam(req);
  res.json(await read((db) => getRoomDetail(db, id, req.user)));
});

/**
 * POST /study-rooms/:id/join -> RoomDetail  (404 ROOM_NOT_FOUND)
 * Idempotent: joining the room you are already in keeps the same sitting (refresh, reconnect).
 * Joining another room first ends the open sitting there (end_reason = switched), in this same transaction.
 * join_study_room() locks the student's row, and a partial unique index allows one open sitting per student,
 * so two joins arriving at once (two tabs, double click) can never open two sittings.
 */
studyRoomsRouter.post("/:id/join", async (req, res) => {
  const id = roomIdParam(req);
  const detail = await withClockRetry(async (db) => {
    const room = await findListedRoom(db, id); // unknown, archived or idle for 24 h -> 404
    await db.query("select join_study_room($1, $2)", [room.id, req.user.id]);
    return getRoomDetail(db, id, req.user); // same transaction: the new sitting is visible, sittingSeconds = 0
  });
  res.json(detail);
});

/**
 * POST /study-rooms/:id/leave -> RoomDetail  (404 ROOM_NOT_FOUND)
 * Ends the student's open sitting in this room at now() (end_reason = left). History is append-only:
 * only left_at and end_reason are filled. A sitting already silent for 90 s ends at its last heartbeat instead
 * (end_reason = timeout), via leave_study_room(). Idempotent: leaving again, or a room you are not in, changes nothing.
 */
studyRoomsRouter.post("/:id/leave", async (req, res) => {
  const id = roomIdParam(req);
  const detail = await withClockRetry(async (db) => {
    const room = await findListedRoom(db, id);
    await db.query("select leave_study_room($1, $2)", [room.id, req.user.id]);
    return getRoomDetail(db, id, req.user); // same transaction: the frozen time is exact as of serverTime
  });
  res.json(detail);
});

const notInRoom = () => new HttpError(409, "NOT_IN_ROOM", "You’re no longer in this room.");

/**
 * POST /study-rooms/:id/heartbeat -> { serverTime, inRoom: true }  (409 NOT_IN_ROOM)
 * Called every 20 s by the room page. heartbeat_study_room() only touches an open sitting HERE whose last
 * heartbeat is less than 90 s old, so a late heartbeat can never revive an expired sitting (rule 4).
 * The contract has no 404 here: an unknown room simply means "not in this room".
 */
studyRoomsRouter.post("/:id/heartbeat", async (req, res) => {
  if (!UUID.test(req.params.id)) throw notInRoom();
  const result = await withClockRetry(async (db) => {
    const { rows } = await db.query("select id from study_rooms where public_id = $1", [req.params.id]);
    if (!rows[0]) throw notInRoom();
    await db.query("select heartbeat_study_room($1, $2)", [rows[0].id, req.user.id]); // raises NOT_IN_ROOM (TW409)
    return { serverTime: await serverTime(db), inRoom: true }; // same now() as last_heartbeat_at
  });
  res.json(result);
});

/**
 * POST /study-rooms/:id/report { reason, details?, studentId? } -> 204. Reports the room, or one student who studied in it
 * (studentId = their public id). It lands in the admin queue (docs/study-with-me-admin.md). Reporting the same target
 * twice while the first report is open changes nothing: 409 ALREADY_REPORTED.
 */
studyRoomsRouter.post("/:id/report", async (req, res) => {
  const id = roomIdParam(req);
  const { reason, details = "", studentId } = req.body ?? {};
  const fields = {};
  if (typeof reason !== "string" || reason.trim().length < 3 || reason.trim().length > 100) fields.reason = "Choose or write a reason (3 to 100 characters).";
  if (typeof details !== "string" || details.trim().length > 1000) fields.details = "Keep the details under 1000 characters.";
  if (studentId != null && (typeof studentId !== "string" || !UUID.test(studentId))) fields.studentId = "Unknown student.";
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

  await withTransaction(async (db) => {
    const room = await findListedRoom(db, id);
    let reportedId = null;
    if (studentId != null) {
      const { rows } = await db.query(
        `select u.id from users u where u.public_id = $2
            and exists (select 1 from study_sittings s where s.room_id = $1 and s.student_id = u.id)`,
        [room.id, studentId],
      );
      if (!rows[0] || rows[0].id === req.user.id)
        throw new HttpError(422, "VALIDATION_ERROR", "Unknown student.", { fields: { studentId: "Unknown student." } });
      reportedId = rows[0].id;
    }
    try {
      await db.query(
        `insert into study_room_reports (room_id, reporter_id, reported_student_id, reason, details) values ($1, $2, $3, $4, $5)`,
        [room.id, req.user.id, reportedId, reason.trim(), details.trim()],
      );
    } catch (err) {
      if (err.code === "23505") throw new HttpError(409, "ALREADY_REPORTED", "You already reported this. An admin will look at it.");
      throw err;
    }
  });
  res.status(204).end();
});
