import { useCallback, useState } from "react";
import Icon from "../../Components/uiC/Icon.jsx";
import Chips from "../../Components/uiC/Chips.jsx";
import ActivityBarChart from "../../Components/sharedC/ActivityBarChart.jsx";
import { useLiveQuery } from "../../hooks/useLiveQuery.js";
import { clearSession, getSession } from "../../services/authService.js";
import { RANGES, getAdminOverview } from "../../services/adminDashboardService.js";

/**
 * Admin: Overview (/admin). Every number comes from GET /admin/overview (adminDashboardService);
 * a metric the server doesn't provide is shown as "not available", never as 0 or a placeholder value.
 * Refreshes every minute while the tab is visible (useLiveQuery); a failed refresh keeps the last data and says so.
 */

const REFRESH_MS = 60_000;

const PATHS = {
  students: "/admin/registrations",
  users: "/admin/users",
  sessions: "/admin/sessions",
  approvals: "/admin/sessions/approvals",
  study: "/admin/study",
  reports: "/admin/reports",
  resources: "/admin/resources",
  announcements: "/admin/announcements",
};

const nf = new Intl.NumberFormat();
const fmtNum = (v) => (v == null ? "—" : nf.format(v));
const fmtHours = (v) => (v == null ? "—" : `${nf.format(Math.round(v * 10) / 10)} h`);

/** Sum of the queues the server reports; null only when it reports none of them. */
const sumKnown = (...values) => (values.every((v) => v == null) ? null : values.reduce((n, v) => n + (v ?? 0), 0));

function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
function relTime(iso, now = Date.now()) {
  const sec = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(sec);
  if (abs < 60) return "just now";
  if (abs < 3600) return rtf.format(Math.round(sec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), "hour");
  if (abs < 30 * 86400) return rtf.format(Math.round(sec / 86400), "day");
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function errorCopy(err) {
  if (err?.code === "NOT_CONFIGURED") {
    return {
      title: "The server isn't connected yet",
      text: "Statistics appear here once the TANAWAR API is configured. Nothing is shown until then, so no number on this page is ever made up.",
    };
  }
  if (err?.status === 401) return { title: "Your session has expired", text: "Sign in again to see the dashboard." };
  if (err?.status === 403) return { title: "Admins only", text: "Your account doesn't have access to the admin dashboard." };
  return { title: "Couldn't load the dashboard", text: err?.message || "Something went wrong. Try again in a moment." };
}

/* ───────────── building blocks ───────────── */

function Panel({ title, subtitle, action, className = "", children }) {
  return (
    <section className={`flex min-w-0 flex-col gap-4 rounded-md border border-line bg-surface p-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-sm font-extrabold leading-5 text-fg">{title}</h2>
          {subtitle && <p className="text-[13px] leading-[19px] text-fg-2">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

const PanelLink = ({ href, children }) => (
  <a href={href} className="inline-flex items-center gap-1 rounded-md text-sm font-bold leading-5 text-primary-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
    {children}
  </a>
);

/** "This data isn't provided by the server yet": distinct from an empty result. */
function Unavailable({ what, compact = false }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-2 rounded border border-dashed border-line bg-bg px-4 text-center ${compact ? "py-5" : "min-h-[180px] py-8"}`}>
      <Icon name="inbox" className="text-fg-3" />
      <p className="text-sm font-bold text-fg">Not available yet</p>
      <p className="max-w-xs text-[13px] leading-[19px] text-fg-2">{what}</p>
    </div>
  );
}

const TONES = {
  blue: "bg-primary-soft text-primary-text",
  green: "bg-success-soft text-success-ink",
  warn: "bg-warn-soft text-warn",
};

const CARD = "rounded-md border border-line bg-surface";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";

function Skeleton({ className = "" }) {
  return <div className={`animate-pulse rounded-md bg-surface-2 motion-reduce:animate-none ${className}`} />;
}

function LoadingState() {
  return (
    <div role="status" aria-label="Loading the dashboard" className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <Skeleton className="h-[420px] lg:col-span-2" />
      <Skeleton className="h-[420px]" />
      <Skeleton className="h-[300px]" />
      <Skeleton className="h-[300px] lg:col-span-2" />
    </div>
  );
}

/** Retrying can't fix an expired session: drop it and go to the landing page, where the sign-in is. */
function signInAgain() {
  clearSession();
  window.location.assign("/");
}

function ErrorState({ error, onRetry }) {
  const { title, text } = errorCopy(error);
  return (
    <section role="alert" className="flex flex-col items-center gap-3 rounded-md border border-line bg-surface px-6 py-14 text-center">
      <span className="flex size-14 items-center justify-center rounded-md bg-danger-soft text-live">
        <Icon name="alert" size="lg" />
      </span>
      <h2 className="text-lg font-extrabold leading-6 text-fg">{title}</h2>
      <p className="max-w-md text-sm leading-6 text-fg-2">{text}</p>
      {error?.code !== "NOT_CONFIGURED" && error?.status !== 403 && (
        <button
          type="button"
          onClick={error?.status === 401 ? signInAgain : onRetry}
          className="mt-1 inline-flex h-[38px] cursor-pointer items-center gap-2 rounded bg-primary px-3.5 text-sm font-bold text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/40"
        >
          <Icon name="flip" size="sm" /> {error?.status === 401 ? "Sign in again" : "Try again"}
        </button>
      )}
    </section>
  );
}

/* ───────────── sections ───────────── */

/** Shortcuts on the right of the tab row, with how much work is waiting behind each. */
function ActionBar({ stats }) {
  const actions = [
    { label: "Verify students", icon: "userCheck", href: PATHS.students, count: stats?.pendingVerifications },
    { label: "Review sessions", icon: "clipboard", href: PATHS.approvals, count: stats?.pendingSessionApprovals },
    { label: "Review reports", icon: "flag", href: PATHS.reports, count: stats?.unresolvedReports },
    { label: "New announcement", icon: "megaphone", href: PATHS.announcements },
  ];
  return (
    <nav aria-label="Quick actions" className="flex flex-wrap items-center divide-x divide-line">
      {actions.map((a) => (
        <a key={a.label} href={a.href} className={`flex items-center gap-2 px-3.5 py-2.5 text-[13px] font-semibold text-fg-2 hover:text-primary-text ${FOCUS}`}>
          <Icon name={a.icon} size="sm" />
          {a.label}
          {a.count ? (
            <span aria-label={`${a.count} pending`} className="rounded-full bg-success px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums text-white">
              {a.count > 99 ? "99+" : a.count}
            </span>
          ) : null}
        </a>
      ))}
    </nav>
  );
}

const SERIES = [
  { key: "registrations", label: "Registrations", format: fmtNum, integer: true, missing: "Needs the registrations API.", emptyText: "No new registrations in this period." },
  { key: "studyHours", label: "Study hours", format: fmtHours, integer: false, missing: "Needs the Study With Me API.", emptyText: "Nobody studied in a room in this period." },
];

/** Main widget: headline numbers over an area chart whose series is picked with the segmented control. */
function ActivityOverview({ data }) {
  const [key, setKey] = useState(SERIES[0].key);
  const series = SERIES.find((x) => x.key === key);
  const { totalStudents, verifiedStudents, activeSessions, studyParticipants } = data.stats;
  const verifiedPct = totalStudents && verifiedStudents != null ? `${Math.round((verifiedStudents / totalStudents) * 100)}% of all` : null;
  const metrics = [
    { label: "Total students", value: totalStudents, href: PATHS.users },
    { label: "Verified students", value: verifiedStudents, hint: verifiedPct, href: PATHS.students },
    { label: "Active sessions", value: activeSessions, hint: "Live or upcoming", href: PATHS.sessions },
    { label: "Studying now", value: studyParticipants, hint: "Study With Me", href: PATHS.study },
  ];
  const points = data.series[key];

  return (
    <section aria-label="Platform activity" className={`${CARD} flex min-w-0 flex-col gap-4 p-5 lg:col-span-2`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-extrabold leading-5 text-fg">Platform activity</h2>
          <p className="text-[13px] leading-[19px] text-fg-2">
            {series.label} over the last {data.days} days{data.days > 31 ? ", by week" : ""}.
          </p>
        </div>
        <div role="group" aria-label="Chart series" className="flex divide-x divide-line overflow-hidden rounded border border-line">
          {SERIES.map((x) => (
            <button
              key={x.key}
              type="button"
              aria-pressed={x.key === key}
              onClick={() => setKey(x.key)}
              className={`cursor-pointer px-3 py-1.5 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 ${
                x.key === key ? "bg-primary-soft text-primary-text" : "text-fg-2 hover:bg-surface-2"
              }`}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {metrics.map((m) => (
          <a key={m.label} href={m.href} className={`group flex min-w-0 flex-col rounded ${FOCUS}`}>
            <span className="text-[13px] text-fg-2 group-hover:text-primary-text">{m.label}</span>
            <span className={`text-2xl font-extrabold leading-8 tabular-nums ${m.value == null ? "text-fg-3" : "text-fg"}`}>{fmtNum(m.value)}</span>
            <span className="text-xs leading-4 text-fg-3">{m.value == null ? "Not available yet" : m.hint}</span>
          </a>
        ))}
      </div>

      {points ? (
        <ActivityBarChart key={key} variant="area" height={220} data={points} title={`${series.label}, last ${data.days} days`} format={series.format} emptyText={series.emptyText} integer={series.integer} />
      ) : (
        <Unavailable what={series.missing} />
      )}
    </section>
  );
}

/** Small number card on the top right; the whole card links to its queue. */
function KpiTile({ label, value, hint, href, tone }) {
  const missing = value == null;
  return (
    <a href={href} className={`${CARD} flex min-w-0 flex-col gap-1 p-5 hover:border-line-strong hover:shadow-raised ${FOCUS}`}>
      <span className={`text-[28px] font-extrabold leading-8 tabular-nums ${missing ? "text-fg-3" : tone && value ? tone : "text-fg"}`}>{fmtNum(value)}</span>
      <span className="text-[13px] font-semibold text-fg">{label}</span>
      <span className="text-xs leading-4 text-fg-3">{missing ? "Not available yet" : hint}</span>
    </a>
  );
}

function SessionActivity({ data }) {
  const points = data.series.sessions;
  const total = data.totals.sessions;
  return (
    <Panel title="Sessions held" subtitle={`Last ${data.days} days${data.days > 31 ? ", by week" : ""}`} className="sm:col-span-2">
      {points ? (
        <>
          <p className="text-[28px] font-extrabold leading-8 tabular-nums text-fg">{fmtNum(total)}</p>
          <ActivityBarChart data={points} title={`Sessions held, last ${data.days} days`} format={fmtNum} emptyText="No sessions in this period." integer height={130} />
        </>
      ) : (
        <Unavailable what="Needs the sessions API: sessions held per day are counted on the server." />
      )}
    </Panel>
  );
}

const QUEUES = [
  { key: "pendingVerifications", label: "Student verifications", href: PATHS.students, color: "text-primary", bar: "bg-primary" },
  { key: "pendingSessionApprovals", label: "Session approvals", href: PATHS.approvals, color: "text-success", bar: "bg-success" },
  { key: "unresolvedReports", label: "Reports", href: PATHS.reports, color: "text-highlight", bar: "bg-highlight" },
];

/** Donut + share bars of everything waiting for an admin. Unavailable queues are left out of the total. */
function PendingBreakdown({ stats }) {
  const known = QUEUES.filter((q) => stats[q.key] != null);
  const total = known.reduce((n, q) => n + stats[q.key], 0);
  const share = (v) => (total ? (v / total) * 100 : 0);
  const slices = known.map((q, i) => ({ ...q, size: share(stats[q.key]), offset: share(known.slice(0, i).reduce((n, p) => n + stats[p.key], 0)) }));

  return (
    <Panel title="Pending work by type" subtitle="Everything waiting for an admin" className="lg:col-span-2">
      {known.length === 0 ? (
        <Unavailable what="Needs the review queues API." />
      ) : (
        <div className="grid flex-1 grid-cols-1 items-center gap-6 sm:grid-cols-2">
          <div className="relative mx-auto size-48">
            <svg aria-hidden="true" viewBox="0 0 36 36" className="size-full -rotate-90">
              <circle cx="18" cy="18" r="14" fill="none" strokeWidth="6" className="stroke-surface-2" />
              {slices.filter((q) => q.size > 0).map((q) => (
                <circle key={q.key} cx="18" cy="18" r="14" fill="none" stroke="currentColor" strokeWidth="6" pathLength="100" strokeDasharray={`${q.size} ${100 - q.size}`} strokeDashoffset={-q.offset} className={q.color} />
              ))}
            </svg>
            <p className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[28px] font-extrabold leading-8 tabular-nums text-fg">{fmtNum(total)}</span>
              <span className="text-xs text-fg-3">{total ? "waiting" : "All clear"}</span>
            </p>
          </div>
          <ul className="flex flex-col gap-4">
            {QUEUES.map((q) => {
              const v = stats[q.key];
              return (
                <li key={q.key}>
                  <a href={q.href} className={`group flex flex-col gap-1.5 rounded ${FOCUS}`}>
                    <span className="flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="text-fg-2 group-hover:text-primary-text">{q.label}</span>
                      <span className="tabular-nums text-fg-3">
                        {v == null ? "Not available yet" : <><b className="text-fg">{fmtNum(v)}</b> ({Math.round(share(v))}%)</>}
                      </span>
                    </span>
                    <span aria-hidden="true" className="h-1.5 overflow-hidden bg-surface-2">
                      <span className={`block h-full ${q.bar}`} style={{ width: `${share(v ?? 0)}%` }} />
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Panel>
  );
}

function PopularModules({ modules, days }) {
  const max = Math.max(1, ...(modules ?? []).map((m) => m.sessions));
  return (
    <Panel title="Popular modules" subtitle={`Most sessions in the last ${days} days`} action={<PanelLink href="/admin/modules">Modules</PanelLink>}>
      {!modules ? (
        <Unavailable what="Needs the sessions API: sessions per module are counted on the server." />
      ) : modules.length === 0 ? (
        <p className="flex min-h-[180px] items-center justify-center text-[13px] text-fg-2">No sessions in this period yet.</p>
      ) : (
        <ol className="flex flex-col gap-3.5" aria-label="Sessions per module">
          {modules.map((m, i) => (
            <li key={m.code ?? m.name} className="flex flex-col gap-1.5" title={`${m.name}: ${fmtNum(m.sessions)} sessions`}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-semibold text-fg">
                  <span className="mr-2 tabular-nums text-fg-3">{i + 1}</span>
                  {m.name}
                  {m.code && <span className="ml-1.5 text-xs font-normal text-fg-3">{m.code}</span>}
                </span>
                <span className="shrink-0 font-bold tabular-nums text-fg">{fmtNum(m.sessions)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (m.sessions / max) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

const TASK_GROUPS = [
  { key: "verifications", label: "Student verifications", icon: "userCheck", href: PATHS.students, missing: "Registration queue unavailable." },
  {
    key: "sessionApprovals",
    label: "Session approvals",
    icon: "clipboard",
    href: PATHS.approvals,
    itemHref: (t) => `${PATHS.approvals}?session=${encodeURIComponent(t.id)}`,
    missing: "Needs the session approvals API.",
  },
  { key: "reports", label: "Reports", icon: "flag", href: PATHS.reports, missing: "Needs the reports API." },
];

function PendingTasks({ tasks, now }) {
  return (
    <Panel title="Pending tasks" subtitle="Oldest first: these have waited the longest">
      <div className="flex flex-col divide-y divide-line">
        {TASK_GROUPS.map((g) => {
          const group = tasks[g.key];
          return (
            <div key={g.key} className="flex flex-col gap-2.5 py-4 first:pt-0 last:pb-0">
              <div className="flex items-center gap-2.5">
                <span className="flex size-8 items-center justify-center rounded bg-primary-soft text-primary-text">
                  <Icon name={g.icon} size="sm" />
                </span>
                <h3 className="flex-1 text-[15px] font-bold text-fg">{g.label}</h3>
                {group && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${group.total ? "bg-warn-soft text-warn" : "bg-success-soft text-success-ink"}`}
                  >
                    {group.total ? `${fmtNum(group.total)} waiting` : "All clear"}
                  </span>
                )}
              </div>
              {!group ? (
                <p className="text-[13px] leading-[19px] text-fg-3">Not available yet. {g.missing}</p>
              ) : group.total === 0 ? (
                <p className="flex items-center gap-1.5 text-[13px] text-fg-2">
                  <Icon name="check" size="sm" className="text-success" /> Nothing waiting for review.
                </p>
              ) : (
                <>
                  <ul className="flex flex-col gap-1">
                    {group.items.map((t) => (
                      <li key={t.id}>
                        <a href={g.itemHref?.(t) ?? g.href} className="flex items-center gap-3 rounded px-2.5 py-2 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm font-semibold text-fg">{t.title}</span>
                            {t.meta && <span className="truncate text-xs text-fg-2">{t.meta}</span>}
                          </span>
                          {t.at && <span className="shrink-0 text-xs text-fg-3">{relTime(t.at, now)}</span>}
                        </a>
                      </li>
                    ))}
                  </ul>
                  <PanelLink href={g.href}>
                    Review all {fmtNum(group.total)} <Icon name="chevronRight" size="sm" />
                  </PanelLink>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

const ACTIVITY = {
  registration: { icon: "userPlus", tone: "blue", text: (a) => <><b>{a.actor}</b> registered and is waiting for verification</> },
  resubmission: { icon: "upload", tone: "blue", text: (a) => <><b>{a.actor}</b> resubmitted their verification documents</> },
  approval: { icon: "verified", tone: "green", text: (a) => <><b>{a.actor}</b> approved <b>{a.subject}</b>’s registration</> },
  rejection: { icon: "userX", tone: "warn", text: (a) => <><b>{a.actor}</b> rejected <b>{a.subject}</b>’s registration</> },
  suspension: { icon: "clock", tone: "warn", text: (a) => <><b>{a.actor}</b> suspended <b>{a.subject}</b>’s account</> },
  reinstatement: { icon: "flip", tone: "green", text: (a) => <><b>{a.actor}</b> reinstated <b>{a.subject}</b>’s account</> },
  ban: { icon: "userX", tone: "warn", text: (a) => <><b>{a.actor}</b> banned <b>{a.subject}</b></> },
  session: { icon: "calendarPlus", tone: "blue", text: (a) => <><b>{a.actor}</b> created the session <b>{a.subject}</b></> },
  sessionApproval: { icon: "clipboard", tone: "green", text: (a) => <><b>{a.actor}</b> approved the session <b>{a.subject}</b></> },
  resource: { icon: "file", tone: "blue", text: (a) => <><b>{a.actor}</b> uploaded <b>{a.subject}</b></> },
  report: { icon: "flag", tone: "warn", text: (a) => <><b>{a.actor}</b> reported <b>{a.subject}</b></> },
  studyRoom: { icon: "lamp", tone: "green", text: (a) => <><b>{a.actor}</b> opened the study room <b>{a.subject}</b></> },
};

function RecentActivity({ activity, now }) {
  return (
    <Panel title="Recent activity" subtitle="Registrations, sessions, approvals and uploads">
      {!activity ? (
        <Unavailable what="Needs the activity API." />
      ) : activity.length === 0 ? (
        <p className="flex min-h-[180px] items-center justify-center text-[13px] text-fg-2">No activity yet.</p>
      ) : (
        <ol className="flex flex-col">
          {activity.map((a, i) => {
            const meta = ACTIVITY[a.type];
            return (
              <li key={a.id} className="relative flex gap-3 pb-4 last:pb-0">
                {i < activity.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[17px] top-9 w-px bg-line" />}
                <span className={`relative flex size-9 shrink-0 items-center justify-center rounded-full ${TONES[meta.tone]}`}>
                  <Icon name={meta.icon} size="sm" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-1">
                  <p className="text-sm leading-5 text-fg-2 [&_b]:font-bold [&_b]:text-fg">{meta.text(a)}</p>
                  <time dateTime={a.at} title={new Date(a.at).toLocaleString()} className="text-xs text-fg-3">
                    {relTime(a.at, now)}
                  </time>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

/* ───────────── page ───────────── */

const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Labelled value in the page header (start date, end date, period). */
function HeaderStat({ label, children }) {
  return (
    <div className="flex flex-col gap-0.5 border-r border-line px-4 first:pl-0">
      <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-fg-3">{label}</span>
      <span className="text-sm font-bold text-fg">{children}</span>
    </div>
  );
}

export default function DashboardP() {
  const [days, setDays] = useState(30);
  const load = useCallback(() => getAdminOverview(days), [days]);
  const { status, data, error, stale, refresh } = useLiveQuery(load, REFRESH_MS);
  const firstName = getSession()?.user?.fullName?.split(" ")[0];
  // Relative times are measured from the server's clock, not the browser's (only used once data exists).
  const now = data ? new Date(data.serverTime).getTime() : 0;
  const updatedAt = data && new Date(data.serverTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">
            {greeting()}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="text-[13px] leading-[19px] text-fg-2">Here’s what’s happening on TANAWAR and what needs your attention.</p>
        </div>
        <div className="flex flex-wrap items-center gap-y-3">
          {data && (
            <>
              <HeaderStat label="Start date">{fmtDate(now - (data.days - 1) * 86_400_000)}</HeaderStat>
              <HeaderStat label="End date">{fmtDate(now)}</HeaderStat>
            </>
          )}
          <div className="px-4">
            <Chips label="Period" value={days} options={RANGES} onChange={setDays} size="s" />
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={status === "loading"}
            className="inline-flex h-[38px] cursor-pointer items-center gap-2 rounded bg-primary px-4 text-sm font-bold text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Icon name="flip" size="sm" /> Refresh
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b border-line">
        <div className="flex flex-wrap items-center gap-x-4">
          <span className="py-2.5 text-[13px] font-bold text-primary-text">Overview</span>
          {data && (
            <p className="flex items-center gap-1.5 border-l border-line pl-4 text-xs text-fg-3" aria-live="polite">
              {stale ? (
                <>
                  <Icon name="warning" size="sm" className="!size-3.5 text-warn" /> Couldn’t refresh. Showing data from {updatedAt}. Retrying…
                </>
              ) : (
                <>
                  <span className="size-2 rounded-full bg-success" aria-hidden="true" /> Updated {updatedAt} · refreshes every minute
                </>
              )}
            </p>
          )}
        </div>
        <ActionBar stats={data?.stats} />
      </div>

      {status === "loading" && !data ? (
        <LoadingState />
      ) : status === "error" && !data ? (
        <ErrorState error={error} onRetry={refresh} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <ActivityOverview data={data} />
            <div className="grid min-w-0 content-start gap-5 sm:grid-cols-2">
              <KpiTile label="Pending approvals" value={sumKnown(data.stats.pendingVerifications, data.stats.pendingSessionApprovals)} hint="Students and sessions" href={PATHS.students} tone="text-warn" />
              <KpiTile label="Unresolved reports" value={data.stats.unresolvedReports} hint="Waiting for a moderator" href={PATHS.reports} tone="text-warn" />
              <SessionActivity data={data} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <PopularModules modules={data.popularModules} days={data.days} />
            <PendingBreakdown stats={data.stats} />
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <PendingTasks tasks={data.tasks} now={now} />
            <RecentActivity activity={data.activity} now={now} />
          </div>
        </>
      )}
    </>
  );
}
