/**
 * Reading study rooms, and the objects the frontend expects (RoomSummary, RoomDetail, MyStudyStats in
 * docs/study-with-me.md). Every function takes `db`, a client from withTransaction(), so all of its queries share
 * one now(): serverTime and every duration in a response are exact as of the same instant (rules 1 and 2).
 * Sittings are always read through the view study_sittings_effective (002_functions.sql), which already ends a
 * sitting at its last heartbeat after 90 s without one (rule 4), even before the sweep job writes it.
 */
import { HttpError } from "../http.js";

/**
 * A room is listed when it is not archived, not closed by an admin AND someone studied there in the last 24 h (or it is less than 24 h old, or an admin reopened it less than 24 h ago).
 * Same rule as archive_idle_study_rooms(), applied at read time so no room lingers until the hourly job runs.
 * `r` is the study_rooms alias. Fixed SQL, never user input.
 */
export const ROOM_IS_LISTED = `
  r.archived_at is null
  and r.closed_at is null
  and (r.created_at > now() - interval '24 hours'
       or r.reopened_at > now() - interval '24 hours'
       or exists (select 1 from study_sittings_effective x
                   where x.room_id = r.id and (x.is_open or x.left_at > now() - interval '24 hours')))`;

/**
 * AdminRoomSummary.status (docs/study-with-me-admin.md): closed by an admin, studying now, or neither.
 * `r` is study_rooms and `a` the per-room sitting aggregate with active_count (see admin.js). Fixed SQL.
 */
export const ROOM_STATUS_SQL = `case when r.closed_at is not null then 'closed' when coalesce(a.active_count, 0) > 0 then 'active' else 'ended' end`;

/** Seconds of a sitting so far (open ones count up to now()). float8 so pg returns a number, not a string. */
const SITTING_SECONDS = `extract(epoch from coalesce(s.left_at, now()) - s.joined_at)::float8`;

/** A room with its module name and creator. Internal ids stay inside the API; JSON only carries public_id. */
export const ROOM_SELECT = `
  select r.id, r.public_id, r.title, m.name as module, r.description, r.created_at,
         c.public_id as creator_public_id, c.full_name as creator_name
    from study_rooms r
    join modules m on m.id = r.module_id
    join users c on c.id = r.created_by`;

/** Unknown, archived or idle rooms all answer the same way (the contract's 404 ROOM_NOT_FOUND). */
export const roomNotFound = () => new HttpError(404, "ROOM_NOT_FOUND", "This study room doesn’t exist anymore.");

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

/** The listed room with this public_id (internal id included, for the write functions), or 404 ROOM_NOT_FOUND. */
export async function findListedRoom(db, publicId) {
  const { rows } = await db.query(`${ROOM_SELECT} where r.public_id = $1 and ${ROOM_IS_LISTED}`, [publicId]);
  if (!rows[0]) throw roomNotFound();
  return rows[0];
}

/** How many participants the room page shows besides the active ones (contract: "all active + top 50 by seconds"). */
const TOP_PARTICIPANTS = 50;

/**
 * RoomDetail = { serverTime, room (RoomSummary without participants), participants, me }.
 * `user` is req.user: `me` is computed from the full list, so it is right even outside the top 50.
 */
export async function getRoomDetail(db, publicId, user) {
  const room = await findListedRoom(db, publicId);
  const students = (await studentsInRooms(db, [room.id])).sort((a, b) => b.seconds - a.seconds);
  const now = await serverTime(db);

  const participants = students
    .filter((p, rank) => p.active || rank < TOP_PARTICIPANTS)
    .map((p) => ({
      ...person(p.public_id, p.full_name),
      seconds: Math.floor(p.seconds),
      active: p.active,
      sittingSeconds: p.active ? Math.floor(p.sitting_seconds) : 0,
      lastSeenAt: p.active ? now : p.last_left_at.toISOString(),
    }));

  const mine = students.find((p) => p.public_id === user.public_id);
  const { participants: _preview, ...summary } = roomSummary(room, students);
  return {
    serverTime: now,
    room: summary,
    participants,
    me: {
      inRoom: Boolean(mine?.active),
      seconds: Math.floor(mine?.seconds ?? 0),
      sittingSeconds: mine?.active ? Math.floor(mine.sitting_seconds) : 0,
    },
  };
}

/** A day counts towards the streak with at least this much study (docs: "consecutive days with ≥ 60 s"). */
const STREAK_MIN_SECONDS = 60;

/**
 * MyStudyStats for GET /study-rooms/me/stats. Days are calendar days in Africa/Algiers and a sitting that crosses
 * midnight is split between the two days: study_daily_seconds() (002_functions.sql) does both, open sittings up to now().
 * Dates travel as 'YYYY-MM-DD' text so the Node process's time zone can never shift them.
 */
export async function getMyStudyStats(db, userId) {
  // Today and this Monday in Algiers, and the first day to read: the student's first sitting (for best day and
  // streak), and at least 7 days back (for last7; this Monday is always inside those 7 days).
  const { rows: [range] } = await db.query(
    `select to_char(today, 'YYYY-MM-DD') as today,
            to_char(date_trunc('week', today)::date, 'YYYY-MM-DD') as monday,
            to_char(least(today - 6, coalesce(first_day, today)), 'YYYY-MM-DD') as from_day
       from (select (now() at time zone 'Africa/Algiers')::date as today,
                    (select (min(joined_at) at time zone 'Africa/Algiers')::date
                       from study_sittings where student_id = $1) as first_day) t`,
    [userId],
  );
  const { rows: days } = await db.query(
    `select to_char(day, 'YYYY-MM-DD') as date, seconds::int as seconds
       from study_daily_seconds($1, $2::date, $3::date)`,
    [userId, range.from_day, range.today],
  ); // one row per day, oldest first, the last one is today

  const { rows: [totals] } = await db.query(
    `select count(*)::int as sittings, coalesce(sum(d), 0) as total, coalesce(max(d), 0) as longest
       from (select extract(epoch from coalesce(left_at, now()) - joined_at)::float8 as d
               from study_sittings_effective where student_id = $1) t`,
    [userId],
  );
  const { rows: [open] } = await db.query(
    `select r.public_id, r.title, extract(epoch from now() - s.joined_at)::float8 as seconds
       from study_sittings_effective s join study_rooms r on r.id = s.room_id
      where s.student_id = $1 and s.is_open`,
    [userId],
  );

  // Streak: count back from today, or from yesterday if today is not a study day (yet).
  let i = days.at(-1).seconds >= STREAK_MIN_SECONDS ? days.length - 1 : days.length - 2;
  let streakDays = 0;
  for (; i >= 0 && days[i].seconds >= STREAK_MIN_SECONDS; i--) streakDays++;

  return {
    serverTime: await serverTime(db),
    active: open ? { roomId: open.public_id, roomTitle: open.title, sittingSeconds: Math.floor(open.seconds) } : null,
    todaySeconds: days.at(-1).seconds,
    weekSeconds: days.filter((d) => d.date >= range.monday).reduce((sum, d) => sum + d.seconds, 0),
    totalSeconds: Math.floor(totals.total),
    longestSittingSeconds: Math.floor(totals.longest),
    bestDaySeconds: Math.max(0, ...days.map((d) => d.seconds)),
    sittings: totals.sittings,
    streakDays,
    last7: days.slice(-7),
  };
}
