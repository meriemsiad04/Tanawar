/**
 * GET /admin/analytics and GET /admin/analytics/export: the platform dashboard, read from the tables students write to.
 * Contract: docs/analytics.md. Nothing here is stored or cached: every call queries the database, in one read-only
 * transaction so all the numbers of a response come from the same snapshot.
 *
 * Days are Africa/Algiers calendar days (no daylight saving there). A period is [from, to] inclusive, at most 366 days,
 * never in the future; the previous period is the same number of days right before it (for the "vs previous" figures).
 *   "Registrations": student accounts created.            "Sessions held" / "Attendance": completed sessions (stored as
 *   completed, or approved and over) and the students who joined them (the same rule as the student's profile heatmap).
 *   "Study hours": time spent in Study With Me rooms, by the day the sitting started.
 *   "Active students": distinct students who joined a session, studied, hosted a session or shared a resource.
 */
import { Router } from "express";
import { transaction, withTransaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { TIME_ZONE } from "../sessions/attendance.js";
import { audit } from "./audit.js";
import { invalid } from "./listing.js";

export const adminAnalyticsRouter = Router();

const MAX_DAYS = 366;
const TOP_MODULES = 8;
const DAY = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/* ───────────── the period ───────────── */

const parseDay = (value) => {
  const ms = DATE.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value ? null : ms;
};
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Today in the university's time zone, as YYYY-MM-DD. */
const todayLocal = () => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());

/** `from` / `to` (YYYY-MM-DD) → the period, or 422. Default: the last 30 days, today included. */
export function readRange(req) {
  const today = parseDay(todayLocal());
  const rawFrom = text(req.query.from);
  const rawTo = text(req.query.to);
  const bad = {};
  let to = today;
  if (rawTo) {
    to = parseDay(rawTo);
    if (to === null) bad.to = "Use a date like 2026-01-31.";
    else if (to > today) bad.to = "The end date can't be in the future.";
  }
  let from = to === null ? null : to - 29 * DAY;
  if (rawFrom) {
    from = parseDay(rawFrom);
    if (from === null) bad.from = "Use a date like 2026-01-31.";
  }
  if (!Object.keys(bad).length && from > to) bad.from = "The start date must be on or before the end date.";
  if (!Object.keys(bad).length && (to - from) / DAY + 1 > MAX_DAYS) bad.from = `Choose at most ${MAX_DAYS} days.`;
  if (Object.keys(bad).length) throw invalid(bad);

  const days = (to - from) / DAY + 1;
  return {
    from: isoDay(from),
    to: isoDay(to),
    days,
    previous: { from: isoDay(from - days * DAY), to: isoDay(from - DAY) },
    // One point per day up to two months, then per week, then per month: charts stay readable.
    granularity: days <= 62 ? "day" : days <= 200 ? "week" : "month",
  };
}

/* ───────────── building blocks ───────────── */

const STUDENT = "u.role = 'student' and u.deleted_at is null";
/** A session that took place: completed, or approved and over (the student profile counts it the same way). */
const HELD = "(s.status = 'completed' or (s.status = 'approved' and s.ends_at <= now()))";
/** $1 = time zone, $2 = from, $3 = to (dates). The period as instants: [start, end). */
const START = "(($2::date)::timestamp at time zone $1)";
const END = "((($3::date) + 1)::timestamp at time zone $1)";
const within = (column) => `${column} >= ${START} and ${column} < ${END}`;

/** Everything a student did that shows they are around: (user_id, at). */
const EVENTS = `(
  select sm.user_id, sm.joined_at as at from session_members sm
  union all select t.student_id, t.joined_at from study_sittings_effective t
  union all select s.host_id, s.created_at from study_sessions s
  union all select r.uploader_id, r.created_at from resources r
)`;
const ACTIVE = `select ev.user_id, ev.at from ${EVENTS} ev join users u on u.id = ev.user_id and ${STUDENT}`;

/** The scalar figures of one period. */
const PERIOD_SQL = `
  select
    (select count(*)::int from users u where ${STUDENT} and ${within("u.created_at")}) as registrations,
    (select count(*)::int from study_sessions s where ${within("s.created_at")}) as "sessionsCreated",
    (select count(*)::int from study_sessions s where ${HELD} and ${within("s.starts_at")}) as "sessionsHeld",
    (select count(*)::int from session_members sm join study_sessions s on s.id = sm.session_id
      where ${HELD} and ${within("s.starts_at")}) as attendance,
    (select count(*)::int from resources r where r.status <> 'rejected' and ${within("r.created_at")}) as resources,
    (select round(coalesce(sum(extract(epoch from coalesce(t.left_at, now()) - t.joined_at)), 0) / 3600, 1)::float8
       from study_sittings_effective t where ${within("t.joined_at")}) as "studyHours",
    (select count(distinct a.user_id)::int from (${ACTIVE}) a where ${within("a.at")}) as "activeStudents",
    (select count(*)::int from feedback f where ${within("f.created_at")}) as feedback`;

const SNAPSHOT_SQL = `
  select
    (select count(*)::int from users u where ${STUDENT}) as "totalStudents",
    (select count(*)::int from users u where ${STUDENT} and u.verification_status = 'approved') as "verifiedStudents",
    (select count(*)::int from users u where ${STUDENT} and u.verification_status = 'pending') as "pendingVerifications",
    (select count(*)::int from study_sessions s where s.status = 'approved' and s.starts_at > now()) as "upcomingSessions",
    (select count(distinct t.student_id)::int from study_sittings_effective t where t.is_open) as "studyingNow",
    (select count(*)::int from feedback f where f.status in ('new', 'in_progress')) as "openFeedback"`;

/** One chart series: a bucket per day / week / month, zeros where nothing happened. $4 = the bucket unit. */
const bucketed = (valueSql, fromSql, whereSql, timeColumn) => `
  with b as (select generate_series(date_trunc($4, $2::date)::date, $3::date, ('1 ' || $4)::interval)::date as d)
  select to_char(b.d, 'YYYY-MM-DD') as date, coalesce(x.value, 0) as value
    from b left join (
      select date_trunc($4, (${timeColumn} at time zone $1))::date as d, ${valueSql} as value
        ${fromSql} where ${whereSql} and ${within(timeColumn)} group by 1
    ) x on x.d = b.d
   order by b.d`;

const SERIES = {
  registrations: bucketed("count(*)::int", "from users u", STUDENT, "u.created_at"),
  sessionsHeld: bucketed("count(*)::int", "from study_sessions s", HELD, "s.starts_at"),
  attendance: bucketed(
    "count(*)::int", "from session_members sm join study_sessions s on s.id = sm.session_id", HELD, "s.starts_at",
  ),
  resources: bucketed("count(*)::int", "from resources r", "r.status <> 'rejected'", "r.created_at"),
  studyHours: bucketed(
    "round(sum(extract(epoch from coalesce(t.left_at, now()) - t.joined_at)) / 3600, 1)::float8",
    "from study_sittings_effective t", "true", "t.joined_at",
  ),
  activeStudents: bucketed("count(distinct a.user_id)::int", `from (${ACTIVE}) a`, "true", "a.at"),
  feedback: bucketed("count(*)::int", "from feedback f", "true", "f.created_at"),
};

const BREAKDOWNS = {
  registrationsByFaculty: `
    select coalesce(fa.name, 'No profile yet') as label, count(*)::int as value
      from users u left join user_profiles p on p.user_id = u.id
      left join departments d on d.id = p.department_id left join faculties fa on fa.id = d.faculty_id
     where ${STUDENT} and ${within("u.created_at")} group by 1 order by 2 desc, 1`,
  registrationsByLevel: `
    select coalesce(p.level::text, 'No profile yet') as label, count(*)::int as value
      from users u left join user_profiles p on p.user_id = u.id
     where ${STUDENT} and ${within("u.created_at")} group by p.level order by p.level nulls last`,
  sessionsByStatus: `
    select s.status::text as label, count(*)::int as value from study_sessions s
     where ${within("s.created_at")} group by 1 order by 2 desc, 1`,
  resourcesByKind: `
    select r.kind::text as label, count(*)::int as value from resources r
     where r.status <> 'rejected' and ${within("r.created_at")} group by 1 order by 2 desc, 1`,
  feedbackByType: `
    select f.type::text as label, count(*)::int as value from feedback f
     where ${within("f.created_at")} group by 1 order by 2 desc, 1`,
  feedbackByStatus: `
    select f.status::text as label, count(*)::int as value from feedback f
     where ${within("f.created_at")} group by 1 order by 2 desc, 1`,
};

const TOP_MODULES_SQL = `
  select m.code, m.name, count(distinct s.id)::int as sessions, count(sm.user_id)::int as attendance
    from study_sessions s join modules m on m.id = s.module_id
    left join session_members sm on sm.session_id = s.id
   where ${HELD} and ${within("s.starts_at")}
   group by m.id order by sessions desc, attendance desc, m.name limit ${TOP_MODULES}`;

/* ───────────── the report ───────────── */

export async function buildAnalytics(db, range) {
  const run = async (sql, from, to, extra = []) => (await db.query(sql, [TIME_ZONE, from, to, ...extra])).rows;
  const { from, to, previous, granularity } = range;

  // One after the other: they share one read-only transaction (one connection), which runs a single query at a time.
  const [current] = await run(PERIOD_SQL, from, to);
  const [before] = await run(PERIOD_SQL, previous.from, previous.to);
  const [snapshot] = (await db.query(SNAPSHOT_SQL)).rows;
  const series = [];
  for (const [key, sql] of Object.entries(SERIES)) series.push([key, await run(sql, from, to, [granularity])]);
  const breakdowns = [];
  for (const [key, sql] of Object.entries(BREAKDOWNS)) breakdowns.push([key, await run(sql, from, to)]);
  const topModules = await run(TOP_MODULES_SQL, from, to);

  const metrics = Object.fromEntries(Object.keys(current).map((k) => [k, { value: current[k], previous: before[k] }]));
  // Every series has the same buckets, so they merge by position.
  const dates = series[0][1].map((p) => p.date);
  const merged = dates.map((date, i) => ({ date, ...Object.fromEntries(series.map(([key, points]) => [key, points[i].value])) }));

  return {
    serverTime: (await db.query("select now() as t")).rows[0].t.toISOString(),
    range,
    snapshot,
    metrics,
    series: merged,
    breakdowns: { ...Object.fromEntries(breakdowns), topModules },
  };
}

const read = (fn) => withTransaction(fn, { readOnly: true });
const view = [requireAuth, requirePermission("analytics.view")];

adminAnalyticsRouter.get("/", view, async (req, res) => {
  const range = readRange(req);
  res.json(await read((db) => buildAnalytics(db, range)));
});

/* ───────────── CSV export ───────────── */

/** A cell: numbers as they are; text quoted, and neutralised if a spreadsheet would run it as a formula. */
function cell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
/** UTF-8 with a byte-order mark (so Excel reads accents) and CRLF line ends. */
const toCsv = (header, rows) => "﻿" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

const LABELS = {
  registrations: "Registrations", sessionsHeld: "Sessions held", attendance: "Attendance", resources: "Resources shared",
  studyHours: "Study hours", activeStudents: "Active students", feedback: "Feedback received",
};
const GROUP_LABELS = {
  registrationsByFaculty: "Registrations by faculty", registrationsByLevel: "Registrations by level",
  sessionsByStatus: "Sessions created by status", resourcesByKind: "Resources by kind",
  feedbackByType: "Feedback by type", feedbackByStatus: "Feedback by status",
};

const DATASETS = {
  /** One row per day / week / month with every metric. */
  overview: async (db, range) => {
    const a = await buildAnalytics(db, range);
    const keys = Object.keys(LABELS);
    return toCsv([range.granularity === "day" ? "Date" : `Start of ${range.granularity}`, ...keys.map((k) => LABELS[k])],
      a.series.map((p) => [p.date, ...keys.map((k) => p[k])]));
  },
  breakdowns: async (db, range) => {
    const a = await buildAnalytics(db, range);
    const rows = Object.entries(GROUP_LABELS).flatMap(([key, label]) => a.breakdowns[key].map((r) => [label, r.label, r.value]));
    for (const m of a.breakdowns.topModules) {
      rows.push(["Sessions held by module", `${m.code} ${m.name}`, m.sessions], ["Attendance by module", `${m.code} ${m.name}`, m.attendance]);
    }
    return toCsv(["Group", "Label", "Value"], rows);
  },
  /** One row per session held in the period. */
  sessions: async (db, range) => {
    const { rows } = await db.query(
      `select to_char(s.starts_at at time zone $1, 'YYYY-MM-DD HH24:MI') as date, s.title, m.code, m.name as module, s.level::text as level,
              s.mode::text as mode, s.type::text as type, s.seats, count(sm.user_id)::int as attendees
         from study_sessions s join modules m on m.id = s.module_id
         left join session_members sm on sm.session_id = s.id
        where ${HELD} and ${within("s.starts_at")} group by s.id, m.id order by s.starts_at, s.id`,
      [TIME_ZONE, range.from, range.to],
    );
    return toCsv(["Date", "Title", "Module code", "Module", "Level", "Mode", "Type", "Seats", "Attendees"],
      rows.map((r) => [r.date, r.title, r.code, r.module, r.level, r.mode, r.type, r.seats, r.attendees]));
  },
  /** One row per submission; no names, matricules or message text. */
  feedback: async (db, range) => {
    const { rows } = await db.query(
      `select to_char(f.created_at at time zone $1, 'YYYY-MM-DD HH24:MI') as date, f.type::text as type, f.status::text as status,
              f.subject, (select count(*)::int from feedback_responses r where r.feedback_id = f.id) as replies
         from feedback f where ${within("f.created_at")} order by f.created_at, f.id`,
      [TIME_ZONE, range.from, range.to],
    );
    return toCsv(["Date", "Type", "Status", "Subject", "Replies"], rows.map((r) => [r.date, r.type, r.status, r.subject, r.replies]));
  },
};

adminAnalyticsRouter.get("/export", requireAuth, requirePermission("analytics.export"), async (req, res) => {
  const dataset = text(req.query.dataset) || "overview";
  if (!Object.hasOwn(DATASETS, dataset)) throw new HttpError(400, "BAD_REQUEST", 'Unknown value for "dataset".');
  const range = readRange(req);
  const csv = await read((db) => DATASETS[dataset](db, range));
  // Exports leave the platform: record who took what.
  await transaction((db) =>
    audit(db, req.user, {
      action: "analytics_exported", category: "analytics",
      target: { type: "analytics", id: dataset, label: `${dataset} (${range.from} to ${range.to})` },
    }),
  );
  res
    .set("Content-Type", "text/csv; charset=utf-8")
    .set("Content-Disposition", `attachment; filename="tanawar-${dataset}-${range.from}_${range.to}.csv"`)
    .send(csv);
});
