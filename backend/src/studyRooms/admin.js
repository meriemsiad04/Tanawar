/**
 * /admin/study-rooms/*: Study With Me from the admin side. Contract: docs/study-with-me-admin.md.
 * Everything is read through study_sittings_effective (the 90 s heartbeat rule) inside one read-only transaction,
 * so serverTime and every duration in a response are exact as of the same instant.
 * Every action is written to study_room_events with the acting admin, in the same transaction as the action.
 */
import { Router } from "express";
import { requireAdmin, requireAuth, requirePermission } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { withTransaction } from "../db.js";
import { HttpError } from "../http.js";
import { TIME_ZONE } from "../sessions/attendance.js";
import { getAnalytics } from "./adminAnalytics.js";
import { ROOM_STATUS_SQL, roomNotFound, serverTime } from "./rooms.js";

export const adminStudyRoomsRouter = Router();
adminStudyRoomsRouter.use(requireAuth, requireAdmin);
const view = requirePermission("study.view");
const moderate = requirePermission("study.moderate");
const reports = requirePermission("reports.handle", "study.view");
const handleReports = requirePermission("reports.handle");

const read = (fn) => withTransaction(fn, { readOnly: true });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REASON_MIN = 10;
const REASON_MAX = 500;
const NOTE_MAX = 1000;
const PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 100;
const ACTIVITY_ITEMS = 60;

const STATUSES = ["active", "ended", "closed"];
const REPORT_STATUSES = ["open", "resolved", "dismissed"];
const SORTS = {
  title: "lower(x.title)",
  createdAt: "x.created_at",
  participants: "x.participant_count",
  totalSeconds: "x.total_seconds",
  lastActivityAt: "x.last_activity_at",
};

const fieldError = (field, message) => new HttpError(422, "VALIDATION_ERROR", message, { fields: { [field]: message } });
const badRequest = (name) => new HttpError(400, "BAD_REQUEST", `Unknown value for "${name}".`);

function oneOf(req, name, allowed) {
  const value = text(req.query[name]);
  if (value && !allowed.includes(value)) throw badRequest(name);
  return value;
}
const positive = (value, fallback) => {
  const n = Number.parseInt(text(value), 10);
  return n > 0 && n < 1_000_000 ? n : fallback;
};
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

/** A reason typed by an admin: `required` -> REASON_MIN to REASON_MAX characters; optional -> empty or up to REASON_MAX. */
function reasonOf(body, { required }) {
  const raw = body?.reason;
  const reason = typeof raw === "string" ? raw.trim() : "";
  if (required && (reason.length < REASON_MIN || reason.length > REASON_MAX))
    throw fieldError("reason", `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.`);
  if (reason.length > REASON_MAX) throw fieldError("reason", `Keep the reason under ${REASON_MAX} characters.`);
  return reason || null;
}

const person = (publicId, fullName, matricule) => ({ id: publicId, fullName, matricule, avatarUrl: null });
const iso = (date) => (date ? date.toISOString() : null);

/* ───────────── room summaries ───────────── */

/**
 * One row per room with everything AdminRoomSummary needs. `where` (fixed SQL, never user input) filters study_rooms
 * as `r` and may use the aggregates as `a`; values go in `params`.
 */
const SUMMARY_SQL = (where = "true") => `
  select r.id, r.public_id, r.title, m.name as module, r.description, r.created_at, r.closed_at,
         h.public_id as host_public_id, h.full_name as host_name, h.matricule as host_matricule,
         coalesce(a.active_count, 0)::int as active_count,
         coalesce(a.participant_count, 0)::int as participant_count,
         floor(coalesce(a.total_seconds, 0))::float8 as total_seconds,
         greatest(r.created_at, a.last_seen, r.closed_at, r.reopened_at) as last_activity_at,
         (select count(*)::int from study_room_reports q where q.room_id = r.id and q.status = 'open') as open_reports,
         ${ROOM_STATUS_SQL} as status
    from study_rooms r
    join modules m on m.id = r.module_id
    join users h on h.id = r.created_by
    left join (
      select room_id,
             count(*) filter (where is_open) as active_count,
             count(distinct student_id) as participant_count,
             sum(extract(epoch from coalesce(left_at, now()) - joined_at)) as total_seconds,
             max(coalesce(left_at, now())) as last_seen
        from study_sittings_effective group by room_id) a on a.room_id = r.id
   where ${where}`;

const summaryOf = (row) => ({
  id: row.public_id,
  title: row.title,
  module: row.module,
  description: row.description,
  visibility: "public",
  status: row.status,
  createdAt: iso(row.created_at),
  lastActivityAt: iso(row.last_activity_at),
  host: person(row.host_public_id, row.host_name, row.host_matricule),
  activeCount: row.active_count,
  participantCount: row.participant_count,
  totalSeconds: row.total_seconds,
  openReports: row.open_reports,
});

/** The room with this public id as a raw row, or 404 ROOM_NOT_FOUND. */
async function findRoom(db, publicId) {
  if (!UUID.test(publicId)) throw roomNotFound();
  const { rows } = await db.query(SUMMARY_SQL("r.public_id = $1"), [publicId]);
  if (!rows[0]) throw roomNotFound();
  return rows[0];
}

/* ───────────── GET ───────────── */

adminStudyRoomsRouter.get("/overview", view, async (req, res) => {
  res.json(
    await read(async (db) => {
      const { rows: [o] } = await db.query(
        `select count(*)::int as "totalRooms",
                count(*) filter (where status = 'active')::int as "activeRooms",
                coalesce(sum(active_count), 0)::int as "studyingNow",
                floor(coalesce(sum(total_seconds), 0))::float8 as "totalSeconds",
                count(*) filter (where open_reports > 0)::int as "reportedRooms",
                coalesce(sum(open_reports), 0)::int as "openReports"
           from (${SUMMARY_SQL()}) x`,
      );
      return { serverTime: await serverTime(db), ...o };
    }),
  );
});

adminStudyRoomsRouter.get("/analytics", requirePermission("analytics.view"), async (req, res) => {
  const days = Number(text(req.query.days) || 30);
  if (![7, 30, 90].includes(days)) throw badRequest("days");
  res.json(await read((db) => getAnalytics(db, days)));
});

adminStudyRoomsRouter.get("/", view, async (req, res) => {
  const params = [];
  const where = ["true"];
  const filter = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  };
  const like = (value) => `%${value.replace(/[\\%_]/g, "\\$&")}%`; // matched literally: % and _ are not wildcards

  const q = text(req.query.q).trim().slice(0, 100);
  if (q) filter("(x.title ilike ? or x.description ilike ? or x.module ilike ?)", like(q));
  const status = oneOf(req, "status", STATUSES);
  if (status) filter("x.status = ?", status);
  if (text(req.query.module)) filter("x.module = ?", text(req.query.module));
  const host = text(req.query.host).trim().slice(0, 100);
  if (host) filter("(x.host_name ilike ? or x.host_matricule ilike ?)", like(host));
  for (const [name, op] of [["from", ">="], ["to", "<="]]) {
    const value = text(req.query[name]);
    if (!value) continue;
    if (!isDate(value)) throw badRequest(name);
    filter(`(x.created_at at time zone '${TIME_ZONE}')::date ${op} ?::date`, value);
  }
  if (text(req.query.reported) === "true") where.push("x.open_reports > 0");

  const sort = SORTS[oneOf(req, "sort", Object.keys(SORTS)) || "createdAt"];
  const order = oneOf(req, "order", ["asc", "desc"]) || "desc";
  const page = positive(req.query.page, 1);
  const pageSize = Math.min(positive(req.query.pageSize, PAGE_SIZE), MAX_PAGE_SIZE);
  const matching = `from (${SUMMARY_SQL()}) x where ${where.join(" and ")}`;

  res.json(
    await read(async (db) => {
      // `sort` and `order` come from the fixed lists above.
      const { rows } = await db.query(
        `select x.* ${matching} order by ${sort} ${order} nulls last, x.id desc limit $${params.length + 1} offset $${params.length + 2}`,
        [...params, pageSize, (page - 1) * pageSize],
      );
      const { rows: [{ n }] } = await db.query(`select count(*)::int as n ${matching}`, params);
      const { rows: modules } = await db.query(
        `select distinct m.name from study_rooms r join modules m on m.id = r.module_id order by m.name`,
      );
      return {
        serverTime: await serverTime(db),
        items: rows.map(summaryOf),
        total: n,
        page,
        pageSize,
        facets: { modules: modules.map((m) => m.name) },
        visibilityAvailable: false, // every student room is public
      };
    }),
  );
});

const reportOf = (r) => ({
  id: String(r.id),
  reason: r.reason,
  details: r.details,
  reporter: person(r.reporter_public_id, r.reporter_name, r.reporter_matricule),
  reportedUser: r.reported_public_id ? person(r.reported_public_id, r.reported_name, r.reported_matricule) : null,
  at: iso(r.created_at),
  status: r.status,
  resolvedBy: r.resolver_name,
  resolvedAt: iso(r.resolved_at),
  resolution: r.resolution,
});

const REPORT_SQL = (where) => `
  select q.id, q.room_id, q.reason, q.details, q.status, q.created_at, q.resolved_at, q.resolution,
         rp.public_id as reporter_public_id, rp.full_name as reporter_name, rp.matricule as reporter_matricule,
         tg.public_id as reported_public_id, tg.full_name as reported_name, tg.matricule as reported_matricule,
         ad.full_name as resolver_name
    from study_room_reports q
    join users rp on rp.id = q.reporter_id
    left join users tg on tg.id = q.reported_student_id
    left join users ad on ad.id = q.resolved_by
   where ${where}`;

adminStudyRoomsRouter.get("/reports", reports, async (req, res) => {
  const status = oneOf(req, "status", REPORT_STATUSES) || "open";
  res.json(
    await read(async (db) => {
      // Open reports: the longest-waiting first. Decided ones: the latest first.
      const { rows } = await db.query(
        `${REPORT_SQL("q.status = $1")} order by q.created_at ${status === "open" ? "asc" : "desc"}, q.id limit 200`,
        [status],
      );
      const { rows: rooms } = await db.query(SUMMARY_SQL("r.id = any($1::bigint[])"), [[...new Set(rows.map((r) => r.room_id))]]);
      const byRoom = new Map(rooms.map((r) => [String(r.id), summaryOf(r)]));
      const { rows: [{ n }] } = await db.query(`select count(*)::int as n from study_room_reports where status = $1`, [status]);
      return {
        serverTime: await serverTime(db),
        items: rows.map((r) => ({ ...reportOf(r), room: byRoom.get(String(r.room_id)) })),
        total: n,
      };
    }),
  );
});

adminStudyRoomsRouter.get("/:id", view, async (req, res) => {
  res.json(
    await read(async (db) => {
      const room = await findRoom(db, req.params.id);
      const now = await serverTime(db);

      const { rows: [host] } = await db.query(
        `select p.level::text as level, d.name as department,
                case when u.status in ('suspended', 'banned') then u.status::text else 'active' end as account_status,
                (select count(*)::int from study_rooms where created_by = u.id) as rooms_created,
                (select floor(coalesce(sum(extract(epoch from coalesce(left_at, now()) - joined_at)), 0))::float8
                   from study_sittings_effective where student_id = u.id) as total_seconds
           from users u
           left join user_profiles p on p.user_id = u.id
           left join departments d on d.id = p.department_id
          where u.id = (select created_by from study_rooms where id = $1)`,
        [room.id],
      );

      const { rows: people } = await db.query(
        `select u.public_id, u.full_name, u.matricule, p.level::text as level,
                bool_or(s.is_open) as active,
                floor(sum(extract(epoch from coalesce(s.left_at, now()) - s.joined_at)))::float8 as seconds,
                floor(coalesce(max(case when s.is_open then extract(epoch from now() - s.joined_at) end), 0))::float8 as sitting_seconds,
                count(*)::int as sittings, min(s.joined_at) as joined_at, max(coalesce(s.left_at, now())) as last_seen_at,
                exists (select 1 from study_room_events e
                         where e.room_id = $1 and e.student_id = u.id and e.type = 'user_warned') as warned
           from study_sittings_effective s
           join users u on u.id = s.student_id
           left join user_profiles p on p.user_id = u.id
          where s.room_id = $1
          group by u.id, p.level
          order by active desc, seconds desc, u.full_name`,
        [room.id],
      );

      const { rows: activity } = await db.query(
        `select * from (
           select 'created' as id, 'created' as type, h.full_name as by, r.created_at as at, null::text as reason,
                  null::float8 as seconds, null::text as target, null::int as ended
             from study_rooms r join users h on h.id = r.created_by where r.id = $1
           union all
           select 'j' || s.id, 'joined', u.full_name, s.joined_at, null, null, null, null
             from study_sittings_effective s join users u on u.id = s.student_id where s.room_id = $1
           union all
           select 'l' || s.id, case when s.end_reason = 'timeout' then 'timeout' else 'left' end, u.full_name, s.left_at, null,
                  floor(extract(epoch from s.left_at - s.joined_at))::float8, null, null
             from study_sittings_effective s join users u on u.id = s.student_id
            where s.room_id = $1 and s.left_at is not null and s.end_reason in ('left', 'switched', 'timeout')
           union all
           select 'e' || e.id, e.type, a.full_name, e.created_at, e.reason, null, t.full_name, e.ended
             from study_room_events e left join users a on a.id = e.admin_id left join users t on t.id = e.student_id
            where e.room_id = $1 and e.type <> 'note_added'
           union all
           select 'n' || n.id, 'note_added', a.full_name, n.created_at, null, null, null, null
             from study_room_notes n left join users a on a.id = n.admin_id where n.room_id = $1
           union all
           select 'r' || q.id, 'reported', u.full_name, q.created_at, q.reason, null, null, null
             from study_room_reports q join users u on u.id = q.reporter_id where q.room_id = $1
         ) x order by at desc, id desc limit ${ACTIVITY_ITEMS + 1}`,
        [room.id],
      );

      const { rows: reports } = await db.query(`${REPORT_SQL("q.room_id = $1")} order by q.created_at desc, q.id desc`, [room.id]);
      const { rows: notes } = await db.query(
        `select n.id, n.text, a.full_name as by, n.created_at as at
           from study_room_notes n left join users a on a.id = n.admin_id
          where n.room_id = $1 order by n.created_at desc, n.id desc`,
        [room.id],
      );
      const closer = room.closed_at
        ? (await db.query(`select u.full_name, r.closed_reason from study_rooms r left join users u on u.id = r.closed_by where r.id = $1`, [room.id])).rows[0]
        : null;

      return {
        ...summaryOf(room),
        serverTime: now,
        closedAt: iso(room.closed_at),
        closedReason: closer?.closed_reason ?? null,
        closedBy: closer?.full_name ?? null,
        host: {
          ...person(room.host_public_id, room.host_name, room.host_matricule),
          level: host.level,
          department: host.department,
          accountStatus: host.account_status,
          roomsCreated: host.rooms_created,
          totalSeconds: host.total_seconds,
        },
        participants: people.map((p) => ({
          ...person(p.public_id, p.full_name, p.matricule),
          level: p.level,
          active: Boolean(p.active),
          seconds: p.seconds,
          sittingSeconds: p.active ? p.sitting_seconds : 0,
          sittings: p.sittings,
          joinedAt: iso(p.joined_at),
          lastSeenAt: p.active ? now : iso(p.last_seen_at),
          warned: p.warned,
        })),
        activity: activity.slice(0, ACTIVITY_ITEMS).map(({ ended, reason, seconds, target, at, ...a }) => ({
          ...a,
          at: iso(at),
          ...(reason && { reason }),
          ...(seconds != null && { seconds }),
          ...(target && { target }),
          ...(ended != null && { ended }),
        })),
        activityTruncated: activity.length > ACTIVITY_ITEMS,
        reports: reports.map(reportOf),
        notes: notes.map((n) => ({ id: String(n.id), text: n.text, by: n.by, at: iso(n.at) })),
      };
    }),
  );
});

/* ───────────── actions ───────────── */

/** Locks the room row (so a join or another admin action can't interleave) and returns it, or 404. */
async function lockRoom(db, publicId) {
  if (!UUID.test(publicId)) throw roomNotFound();
  const { rows } = await db.query(
    `select id, closed_at, created_by from study_rooms where public_id = $1 for update`,
    [publicId],
  );
  if (!rows[0]) throw roomNotFound();
  return rows[0];
}

const addEvent = async (db, { roomId, type, adminId, studentId = null, reason = null, ended = null }) =>
  (await db.query(
    `insert into study_room_events (room_id, type, admin_id, student_id, reason, ended) values ($1, $2, $3, $4, $5, $6) returning id`,
    [roomId, type, adminId, studentId, reason, ended],
  )).rows[0].id;

const notify = (db, { recipientId, type, adminId, eventId }) =>
  db.query(
    `insert into notifications (recipient_id, type, actor_id, study_room_event_id) values ($1, $2, $3, $4)`,
    [recipientId, type, adminId, eventId],
  );

/** An open sitting ends now; one silent for 90 s ended at its last heartbeat (rule 4), so it isn't counted as open. */
const END_SITTING = (reason) => `
  update study_sittings set left_at = now(), end_reason = '${reason}'
   where left_at is null and last_heartbeat_at >= now() - interval '90 seconds'`;

/** Ends every open sitting; closes the room. Nobody can join a closed room, and it disappears from the students' list. */
adminStudyRoomsRouter.post("/:id/close", moderate, async (req, res) => {
  const reason = reasonOf(req.body, { required: true });
  await withTransaction(async (db) => {
    const room = await lockRoom(db, req.params.id);
    if (room.closed_at) throw new HttpError(409, "INVALID_TRANSITION", "This room is already closed.");
    await db.query(
      `update study_rooms set closed_at = now(), closed_by = $2, closed_reason = $3 where id = $1`,
      [room.id, req.user.id, reason],
    );
    // Sittings silent for 90 s are timeouts at their last heartbeat, not students who were stopped by the admin.
    await db.query(
      `update study_sittings set left_at = last_heartbeat_at, end_reason = 'timeout'
        where room_id = $1 and left_at is null and last_heartbeat_at < now() - interval '90 seconds'`,
      [room.id],
    );
    const { rowCount: ended } = await db.query(`${END_SITTING("room_closed")} and room_id = $1`, [room.id]);
    const eventId = await addEvent(db, { roomId: room.id, type: "closed", adminId: req.user.id, reason, ended });
    await notify(db, { recipientId: room.created_by, type: "study_room_closed", adminId: req.user.id, eventId });
  });
  res.status(204).end();
});

adminStudyRoomsRouter.post("/:id/reopen", moderate, async (req, res) => {
  const reason = reasonOf(req.body, { required: false });
  await withTransaction(async (db) => {
    const room = await lockRoom(db, req.params.id);
    if (!room.closed_at) throw new HttpError(409, "INVALID_TRANSITION", "This room is not closed.");
    // Listed again for 24 h even if it was archived, like a new room.
    await db.query(
      `update study_rooms set closed_at = null, closed_by = null, closed_reason = null, archived_at = null, reopened_at = now()
        where id = $1`,
      [room.id],
    );
    await addEvent(db, { roomId: room.id, type: "reopened", adminId: req.user.id, reason });
  });
  res.status(204).end();
});

/** The student (public id) with a row in `users`, or 404. */
async function findStudent(db, publicId) {
  const { rows } = UUID.test(publicId)
    ? await db.query(`select id from users where public_id = $1 and role = 'student' and deleted_at is null`, [publicId])
    : { rows: [] };
  if (!rows[0]) throw new HttpError(404, "STUDENT_NOT_FOUND", "Student not found.");
  return rows[0].id;
}

adminStudyRoomsRouter.post("/:id/participants/:studentId/remove", moderate, async (req, res) => {
  const reason = reasonOf(req.body, { required: true });
  await withTransaction(async (db) => {
    const room = await lockRoom(db, req.params.id);
    const studentId = await findStudent(db, req.params.studentId);
    await db.query("select 1 from users where id = $1 for no key update", [studentId]); // serialise with their own join / leave
    const { rowCount } = await db.query(`${END_SITTING("removed")} and room_id = $1 and student_id = $2`, [room.id, studentId]);
    if (!rowCount) throw new HttpError(409, "NOT_IN_ROOM", "This student is no longer studying in this room.");
    const eventId = await addEvent(db, { roomId: room.id, type: "participant_removed", adminId: req.user.id, studentId, reason });
    await notify(db, { recipientId: studentId, type: "study_room_removed", adminId: req.user.id, eventId });
  });
  res.status(204).end();
});

adminStudyRoomsRouter.post("/:id/participants/:studentId/warn", moderate, async (req, res) => {
  const reason = reasonOf(req.body, { required: true });
  await withTransaction(async (db) => {
    const room = await lockRoom(db, req.params.id);
    const studentId = await findStudent(db, req.params.studentId);
    const { rowCount } = await db.query(`select 1 from study_sittings where room_id = $1 and student_id = $2 limit 1`, [room.id, studentId]);
    if (!rowCount) throw new HttpError(404, "PARTICIPANT_NOT_FOUND", "This student never studied in this room.");
    const eventId = await addEvent(db, { roomId: room.id, type: "user_warned", adminId: req.user.id, studentId, reason });
    await notify(db, { recipientId: studentId, type: "account_warning", adminId: req.user.id, eventId });
  });
  res.status(204).end();
});

adminStudyRoomsRouter.post("/:id/notes", moderate, async (req, res) => {
  const raw = req.body?.text;
  const note = typeof raw === "string" ? raw.trim() : "";
  if (!note || note.length > NOTE_MAX) throw fieldError("text", `Write a note of 1 to ${NOTE_MAX} characters.`);
  const created = await withTransaction(async (db) => {
    const room = await lockRoom(db, req.params.id);
    const { rows: [n] } = await db.query(
      `insert into study_room_notes (room_id, admin_id, text) values ($1, $2, $3) returning id, created_at`,
      [room.id, req.user.id, note],
    );
    await addEvent(db, { roomId: room.id, type: "note_added", adminId: req.user.id });
    return n;
  });
  res.status(201).json({ id: String(created.id), text: note, by: req.user.full_name, at: created.created_at.toISOString() });
});

/** resolve | dismiss: only an open report can be decided (409 otherwise); the report must belong to this room. */
for (const [verb, status, event] of [["resolve", "resolved", "report_resolved"], ["dismiss", "dismissed", "report_dismissed"]]) {
  adminStudyRoomsRouter.post(`/:id/reports/:reportId/${verb}`, handleReports, async (req, res) => {
    const raw = req.body?.note;
    const note = typeof raw === "string" ? raw.trim() : "";
    if (note.length > REASON_MAX) throw fieldError("note", `Keep the note under ${REASON_MAX} characters.`);
    await withTransaction(async (db) => {
      const room = await lockRoom(db, req.params.id);
      const notFound = new HttpError(404, "REPORT_NOT_FOUND", "Report not found.");
      if (!/^\d{1,15}$/.test(req.params.reportId)) throw notFound;
      const { rows: [report] } = await db.query(
        `select status from study_room_reports where id = $1 and room_id = $2 for update`,
        [req.params.reportId, room.id],
      );
      if (!report) throw notFound;
      if (report.status !== "open") throw new HttpError(409, "INVALID_TRANSITION", "This report was already decided.");
      await db.query(
        `update study_room_reports set status = $2, resolved_by = $3, resolved_at = now(), resolution = $4 where id = $1`,
        [req.params.reportId, status, req.user.id, note || null],
      );
      await addEvent(db, { roomId: room.id, type: event, adminId: req.user.id, reason: note || null });
    });
    res.status(204).end();
  });
}
