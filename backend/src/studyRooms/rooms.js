/**
 * Reading study rooms, and the objects the frontend expects (RoomSummary, RoomDetail, MyStudyStats in
 * docs/study-with-me.md). Every function takes `db`, a client from withTransaction(), so all of its queries share
 * one now(): serverTime and every duration in a response are exact as of the same instant (rules 1 and 2).
 * Sittings are always read through the view study_sittings_effective (002_functions.sql), which already ends a
 * sitting at its last heartbeat after 90 s without one (rule 4), even before the sweep job writes it.
 */

/**
 * A room is listed when it is not archived AND someone studied there in the last 24 h (or it is less than 24 h old).
 * Same rule as archive_idle_study_rooms(), applied at read time so no room lingers until the hourly job runs.
 * `r` is the study_rooms alias. Fixed SQL, never user input.
 */
export const ROOM_IS_LISTED = `
  r.archived_at is null
  and (r.created_at > now() - interval '24 hours'
       or exists (select 1 from study_sittings_effective x
                   where x.room_id = r.id and (x.is_open or x.left_at > now() - interval '24 hours')))`;

/** Seconds of a sitting so far (open ones count up to now()). float8 so pg returns a number, not a string. */
const SITTING_SECONDS = `extract(epoch from coalesce(s.left_at, now()) - s.joined_at)::float8`;

/** A room with its module name and creator. Internal ids stay inside the API; JSON only carries public_id. */
export const ROOM_SELECT = `
  select r.id, r.public_id, r.title, m.name as module, r.description, r.created_at,
         c.public_id as creator_public_id, c.full_name as creator_name
    from study_rooms r
    join modules m on m.id = r.module_id
    join users c on c.id = r.created_by`;

/** The database clock, as the ISO string every response carries. */
export const serverTime = async (db) => (await db.query("select now() as t")).rows[0].t.toISOString();

// Avatars are not served by the API yet, so avatarUrl is always null (the frontend shows initials).
const person = (publicId, fullName) => ({ id: publicId, fullName, avatarUrl: null });

/** Per room and student: total seconds there, whether a sitting is open now, the open sitting so far, last left_at. */
export async function studentsInRooms(db, roomIds) {
  const { rows } = await db.query(
    `select s.room_id, u.public_id, u.full_name,
            sum(${SITTING_SECONDS}) as seconds,
            bool_or(s.is_open) as active,
            max(case when s.is_open then ${SITTING_SECONDS} else 0 end) as sitting_seconds,
            max(s.left_at) as last_left_at
       from study_sittings_effective s
       join users u on u.id = s.student_id
      where s.room_id = any($1::bigint[])
      group by s.room_id, u.public_id, u.full_name`,
    [roomIds],
  );
  return rows;
}

/** RoomSummary: activeCount = open sittings, totalSeconds = all sittings ever, participants = up to 6 active, most time first. */
export function roomSummary(room, students) {
  const active = students.filter((p) => p.active).sort((a, b) => b.seconds - a.seconds);
  return {
    id: room.public_id,
    title: room.title,
    module: room.module,
    description: room.description,
    createdAt: room.created_at.toISOString(),
    creator: person(room.creator_public_id, room.creator_name),
    activeCount: active.length,
    totalSeconds: Math.floor(students.reduce((total, p) => total + p.seconds, 0)),
    participants: active
      .slice(0, 6)
      .map((p) => ({ ...person(p.public_id, p.full_name), seconds: Math.floor(p.seconds), active: true })),
  };
}

/** The room the student is studying in right now (public_id), or null. */
async function activeRoomOf(db, userId) {
  const { rows } = await db.query(
    `select r.public_id from study_sittings_effective s join study_rooms r on r.id = s.room_id
      where s.student_id = $1 and s.is_open`,
    [userId],
  );
  return rows[0]?.public_id ?? null;
}

/** GET /study-rooms: listed rooms, most active first, then most studied, then newest. */
export async function listStudyRooms(db, userId) {
  const { rows: rooms } = await db.query(`${ROOM_SELECT} where ${ROOM_IS_LISTED}`);
  const byRoom = new Map(rooms.map((r) => [String(r.id), []]));
  for (const s of await studentsInRooms(db, rooms.map((r) => r.id))) byRoom.get(String(s.room_id)).push(s);

  const summaries = rooms
    .map((r) => roomSummary(r, byRoom.get(String(r.id))))
    .sort((a, b) => b.activeCount - a.activeCount || b.totalSeconds - a.totalSeconds || b.createdAt.localeCompare(a.createdAt));

  return { serverTime: await serverTime(db), myActiveRoomId: await activeRoomOf(db, userId), rooms: summaries };
}
