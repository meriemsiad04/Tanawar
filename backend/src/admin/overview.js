/**
 * /admin/overview, /admin/counts and /admin/notifications: the admin home page, navbar badges and bell.
 * Contract: docs/admin-dashboard.md and the header of src/services/adminDashboardService.js.
 *
 * Everything is read from the tables students write to (sign-up, sessions, resources).
 * Study With Me numbers come from the sittings. General reports have no API yet, so nothing can create that data:
 * those fields are null ("not available" in the UI), never 0.
 */
import { Router } from "express";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { TIME_ZONE } from "../sessions/attendance.js";

export const adminOverviewRouter = Router();
// Per route, not router.use(): this router is mounted on /admin, which other routers share.
const perm = (...keys) => [requireAuth, requirePermission(...keys)];

const RANGES = ["7", "30", "90"];
const TASK_ITEMS = 4;
const ACTIVITY_ITEMS = 12;
const MODULE_ITEMS = 6;
const NOTIFICATION_ITEMS = 30;

const STUDENT = "u.role = 'student' and u.deleted_at is null";
/** A session that took place (or is running): published and its start time has passed. */
const HELD = "s.status in ('approved', 'completed') and s.starts_at <= now()";
/** First instant of the period: `$1` days ending today, in the university's time zone ($2). */
const SINCE = "(((now() at time zone $2)::date - ($1::int - 1))::timestamp at time zone $2)";
const day = (column) => `to_char(${column} at time zone $2, 'YYYY-MM-DD')`;

const counts = () =>
  queryOne(
    `select (select count(*)::int from users u where ${STUDENT} and u.verification_status = 'pending') as "pendingVerifications",
            (select count(*)::int from study_sessions where status = 'pending') as "pendingSessionApprovals"`,
  );

const studentStats = () =>
  queryOne(
    `select count(*)::int as "totalStudents",
            count(*) filter (where u.verification_status = 'approved')::int as "verifiedStudents"
       from users u where ${STUDENT}`,
  );

const activeSessions = () =>
  queryOne(`select count(*)::int as "activeSessions" from study_sessions where status = 'approved' and ends_at > now()`);

const registrationSeries = (days) =>
  query(
    `select ${day("u.created_at")} as date, count(*)::int as value
       from users u where ${STUDENT} and u.created_at >= ${SINCE}
      group by 1 order by 1`,
    [days, TIME_ZONE],
  );

const sessionSeries = (days) =>
  query(
    `select ${day("s.starts_at")} as date, count(*)::int as value
       from study_sessions s where ${HELD} and s.starts_at >= ${SINCE}
      group by 1 order by 1`,
    [days, TIME_ZONE],
  );

const popularModules = (days) =>
  query(
    `select m.code, m.name, count(*)::int as sessions
       from study_sessions s join modules m on m.id = s.module_id
      where ${HELD} and s.starts_at >= ${SINCE}
      group by m.id order by sessions desc, m.name limit ${MODULE_ITEMS}`,
    [days, TIME_ZONE],
  );

/** Students studying in a Study With Me room right now (the 90 s heartbeat rule is in the view). */
const studyParticipants = () =>
  queryOne(`select count(distinct student_id)::int as "studyParticipants" from study_sittings_effective where is_open`);

/** Hours of sittings started that day, one decimal. */
const studyHoursSeries = (days) =>
  query(
    `select ${day("s.joined_at")} as date,
            round(sum(extract(epoch from coalesce(s.left_at, now()) - s.joined_at)) / 3600, 1)::float8 as value
       from study_sittings_effective s where s.joined_at >= ${SINCE}
      group by 1 order by 1`,
    [days, TIME_ZONE],
  );

/** Oldest first: the students who have waited the longest. */
const verificationTasks = () =>
  query(
    `select v.id, u.full_name, u.matricule, v.submitted_at,
            (select count(*)::int from verification_submissions a where a.user_id = u.id) as attempts
       from verification_submissions v join users u on u.id = v.user_id
      where v.status = 'pending' and ${STUDENT} and u.verification_status = 'pending'
      order by v.submitted_at, v.id limit ${TASK_ITEMS}`,
  );

const sessionTasks = () =>
  query(
    `select s.public_id, s.title, s.created_at, m.name as module_name, h.full_name as host_name
       from study_sessions s join modules m on m.id = s.module_id join users h on h.id = s.host_id
      where s.status = 'pending'
      order by s.created_at, s.id limit ${TASK_ITEMS}`,
  );

/**
 * The newest events, read from the rows that record them (there is no event table).
 * Names only: no e-mails or matricules. Deleted accounts are left out.
 */
const recentActivity = () => {
  const newest = (sql) => `(${sql} order by at desc limit ${ACTIVITY_ITEMS})`;
  const parts = [
    // A student's first submission is their registration; later ones are resubmissions.
    `select 'sub-' || v.id as id,
            case when exists (select 1 from verification_submissions p where p.user_id = v.user_id and p.id < v.id)
                 then 'resubmission' else 'registration' end as type,
            u.full_name as actor, null::text as subject, v.submitted_at as at
       from verification_submissions v join users u on u.id = v.user_id and u.deleted_at is null`,
    `select 'rev-' || v.id, case when v.status = 'approved' then 'approval' else 'rejection' end,
            r.full_name, u.full_name, v.reviewed_at as at
       from verification_submissions v
       join users u on u.id = v.user_id and u.deleted_at is null
       join users r on r.id = v.reviewed_by
      where v.reviewed_at is not null`,
    `select 'ses-' || s.public_id, 'session', h.full_name, s.title, s.created_at as at
       from study_sessions s join users h on h.id = s.host_id and h.deleted_at is null`,
    // A review that didn't reject was an approval (the session may since have ended or been cancelled).
    `select 'apr-' || s.public_id, 'sessionApproval', r.full_name, s.title, s.reviewed_at as at
       from study_sessions s join users r on r.id = s.reviewed_by
      where s.reviewed_at is not null and s.status <> 'rejected'`,
    `select 'res-' || x.public_id, 'resource', u.full_name, x.title, x.created_at as at
       from resources x join users u on u.id = x.uploader_id and u.deleted_at is null`,
  ];
  return query(`${parts.map(newest).join(" union all ")} order by at desc, id limit ${ACTIVITY_ITEMS}`);
};

/**
 * What the admin bell rings for: documents sent for verification and sessions students created.
 * `sessionRequest` still waits for approval; `session` is already published. Names only.
 */
const notifications = () => {
  const newest = (sql) => `(${sql} order by at desc limit ${NOTIFICATION_ITEMS})`;
  const parts = [
    `select 'sub-' || v.id as id,
            case when exists (select 1 from verification_submissions p where p.user_id = v.user_id and p.id < v.id)
                 then 'resubmission' else 'registration' end as type,
            u.full_name as actor, null::text as subject, v.submitted_at as at
       from verification_submissions v join users u on u.id = v.user_id
      where ${STUDENT}`,
    `select 'ses-' || s.public_id, case when s.status = 'pending' then 'sessionRequest' else 'session' end,
            h.full_name, s.title, s.created_at as at
       from study_sessions s join users h on h.id = s.host_id and h.deleted_at is null
      where s.status in ('pending', 'approved', 'completed')`,
  ];
  return query(`${parts.map(newest).join(" union all ")} order by at desc, id limit ${NOTIFICATION_ITEMS}`);
};

adminOverviewRouter.get("/notifications", perm("notifications.view"), async (req, res) => {
  const { rows } = await notifications();
  res.json(rows.map((n) => ({ ...n, at: n.at.toISOString() })));
});

adminOverviewRouter.get("/overview", perm("dashboard.view"), async (req, res) => {
  const range = req.query.days ?? "30";
  if (!RANGES.includes(range)) throw new HttpError(400, "BAD_REQUEST", `"days" must be one of ${RANGES.join(", ")}.`);
  const days = Number(range);

  const [pending, students, sessions, studying, registrations, held, studyHours, modules, verifications, approvals, activity] = await Promise.all([
    counts(),
    studentStats(),
    activeSessions(),
    studyParticipants(),
    registrationSeries(days),
    sessionSeries(days),
    studyHoursSeries(days),
    popularModules(days),
    verificationTasks(),
    sessionTasks(),
    recentActivity(),
  ]);

  res.json({
    serverTime: new Date().toISOString(),
    stats: { ...students, ...sessions, ...pending, unresolvedReports: null, ...studying },
    series: { registrations: registrations.rows, sessions: held.rows, studyHours: studyHours.rows },
    popularModules: modules.rows,
    activity: activity.rows.map((a) => ({ ...a, at: a.at.toISOString() })),
    tasks: {
      verifications: {
        total: pending.pendingVerifications,
        items: verifications.rows.map((v) => ({
          id: String(v.id),
          title: v.full_name,
          meta: `Matricule ${v.matricule}${v.attempts > 1 ? ` · attempt ${v.attempts}` : ""}`,
          at: v.submitted_at.toISOString(),
        })),
      },
      sessionApprovals: {
        total: pending.pendingSessionApprovals,
        items: approvals.rows.map((s) => ({
          id: s.public_id,
          title: s.title,
          meta: `${s.module_name} · by ${s.host_name}`,
          at: s.created_at.toISOString(),
        })),
      },
      reports: null,
    },
  });
});

adminOverviewRouter.get("/counts", perm("dashboard.view", "notifications.view", "registrations.review", "sessions.moderate"), async (req, res) => {
  res.json({ ...(await counts()), unresolvedReports: null });
});
