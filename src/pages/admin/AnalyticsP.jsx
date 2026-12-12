import { useEffect, useMemo, useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import Chips from "../../Components/uiC/Chips.jsx";
import Disclosure from "../../Components/uiC/Disclosure.jsx";
import ActivityBarChart from "../../Components/sharedC/ActivityBarChart.jsx";
import { DATASETS, PRESETS, exportAnalytics, fmtNum, getAnalytics, presetRange, rangeProblem } from "../../services/adminAnalyticsService.js";
import { FEEDBACK_STATUS, FEEDBACK_TYPES } from "../../services/feedbackService.js";
import { hasPermission } from "../../services/adminSystemService.js";
import { getSession } from "../../services/authService.js";
import { adminErrorText } from "./students/format.js";
import { BreakdownBars, MetricCard } from "./analytics/parts.jsx";

const REFRESH_MS = 60_000;
const hours = (v) => `${v} h`;

/** The cards, in order. `chart: true` = also selectable as the chart's series. */
const METRICS = [
  { key: "registrations", label: "New registrations", icon: "userPlus", chart: true },
  { key: "activeStudents", label: "Active students", icon: "users", chart: true, tint: "bg-success-soft text-success-ink" },
  { key: "sessionsHeld", label: "Sessions held", icon: "calendar", chart: true, tint: "bg-primary-soft text-primary-text" },
  { key: "attendance", label: "Attendance", icon: "userCheck", chart: true, tint: "bg-primary-soft text-primary-text" },
  { key: "resources", label: "Resources shared", icon: "books", chart: true },
  { key: "studyHours", label: "Study hours", icon: "timer", chart: true, fmt: hours, tint: "bg-highlight/20 text-fg" },
  { key: "feedback", label: "Feedback received", icon: "message", chart: true, tint: "bg-warn-soft text-warn" },
  { key: "sessionsCreated", label: "Sessions created", icon: "calendarPlus", tint: "bg-surface-2 text-fg-2" },
];
const CHART_METRICS = METRICS.filter((m) => m.chart);
const METRIC_CHIPS = CHART_METRICS.map((m) => ({ value: m.key, label: m.label }));
/** Presets always mean "up to today", so they are resolved on every load (the page may stay open past midnight). */
const resolveRange = (preset, applied) => (preset === "custom" ? applied : presetRange(PRESETS.find((p) => p.value === preset).days));
const KIND = { file: "Files", link: "Links" };
const cap = (s) => s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

const fmt = (d, o) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, o);
/** Chart points with a short axis label and a long tooltip label per bucket. */
function toPoints(series, granularity, key) {
  return series.map((p) => {
    const value = p[key];
    if (granularity === "month") return { label: fmt(p.date, { month: "short" }), long: fmt(p.date, { month: "long", year: "numeric" }), value };
    if (granularity === "week") return { label: fmt(p.date, { day: "numeric", month: "short" }), long: `Week of ${fmt(p.date, { day: "numeric", month: "short", year: "numeric" })}`, value };
    const first = p.date.endsWith("-01") || p === series[0];
    return {
      label: series.length <= 8 ? fmt(p.date, { weekday: "short" }) : first ? fmt(p.date, { day: "numeric", month: "short" }) : String(Number(p.date.slice(8))),
      long: fmt(p.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
      value,
    };
  });
}

/**
 * Admin: Analytics (/admin/analytics). Statistic cards with the change against the previous period, an interactive chart
 * (pick the series, bars or area, hover or focus for exact values, view as a table), breakdowns and CSV exports, for a
 * preset or custom date range. Every figure is computed by the server from the database on each request, and the page
 * refreshes itself every minute. Spec + backend contract: docs/analytics.md.
 */
export default function AnalyticsP() {
  const user = getSession()?.user;
  const canExport = hasPermission(user, "analytics.export");
  const [preset, setPreset] = useState("30");
  const [custom, setCustom] = useState(() => presetRange(30));
  const [customError, setCustomError] = useState("");
  const [applied, setApplied] = useState(custom); // the custom range that was applied
  const [metric, setMetric] = useState("registrations");
  const [shape, setShape] = useState("bar");
  const [state, setState] = useState({ key: null, data: null, error: null });
  const [updatedAt, setUpdatedAt] = useState(null);
  const [tick, setTick] = useState(0);
  const [exporting, setExporting] = useState("");
  const [notice, setNotice] = useState({ text: "", tone: "ok" });

  const key = `${preset}|${applied.from}|${applied.to}|${tick}`;
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const load = () =>
      getAnalytics(resolveRange(preset, applied), { signal: controller.signal }).then(
        (data) => {
          if (!active) return;
          setState({ key, data, error: null });
          setUpdatedAt(new Date());
        },
        (error) => active && setState((s) => ({ key, data: s.data, error }))
      );
    load();
    const timer = setInterval(() => !document.hidden && load(), REFRESH_MS);
    const onVisible = () => !document.hidden && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Until the answer for the current period arrives, the previous figures stay on screen, dimmed.
  const loading = state.key !== key;

  const a = state.data;
  const metricDef = CHART_METRICS.find((m) => m.key === metric);
  const points = useMemo(() => (a ? toPoints(a.series, a.range.granularity, metric) : []), [a, metric]);

  const applyCustom = (e) => {
    e.preventDefault();
    const problem = rangeProblem(custom);
    setCustomError(problem ?? "");
    if (!problem) setApplied(custom);
  };

  const download = async (dataset) => {
    setExporting(dataset);
    setNotice({ text: "", tone: "ok" });
    try {
      await exportAnalytics(dataset, a?.range ?? resolveRange(preset, applied));
      setNotice({ text: "Your CSV file is downloading.", tone: "ok" });
    } catch (err) {
      setNotice({ text: adminErrorText(err, "The export failed. Please try again."), tone: "error" });
    }
    setExporting("");
  };

  const value = (m) => (m.fmt ?? fmtNum)(a.metrics[m.key].value);
  const b = a?.breakdowns;
  const perSession = a && a.metrics.sessionsHeld.value ? Math.round((a.metrics.attendance.value / a.metrics.sessionsHeld.value) * 10) / 10 : null;

  return (
    <>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1 className="flex items-center gap-2.5 text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">
            Analytics
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-1 text-xs font-bold text-success-ink">
              <span aria-hidden="true" className="size-[7px] animate-pulse rounded-full bg-success motion-reduce:animate-none" /> Live
            </span>
          </h1>
          <p className="max-w-[720px] text-sm leading-5 text-fg-2">
            Students, registrations, sessions, attendance, resources, engagement and feedback, read from the database. Figures compare with the previous period of the same length.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {updatedAt && <span className="hidden text-xs text-fg-3 sm:inline">Updated {updatedAt.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>}
          <Button size="s" variant="outline" className="!border-line-strong !bg-surface !text-fg hover:!bg-surface-2" onClick={() => setTick((t) => t + 1)} aria-label="Refresh">
            <Icon name="flip" size="sm" className={loading ? "animate-spin" : ""} /> Refresh
          </Button>
          {canExport && (
            <Disclosure
              label="Export CSV"
              className="relative"
              triggerClassName="inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-[10px] border border-primary bg-primary px-3.5 text-sm font-bold text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30"
              trigger={() => (
                <>
                  {exporting ? <Icon name="loader" size="sm" className="animate-spin" /> : <Icon name="download" size="sm" />} Export CSV <Icon name="chevronDown" size="sm" />
                </>
              )}
              panelClassName="right-0 mt-2 w-80"
            >
              <p className="px-3 pb-1 pt-2 text-xs text-fg-3">For {a ? `${a.range.from} → ${a.range.to}` : "the selected period"}</p>
              {DATASETS.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  disabled={Boolean(exporting)}
                  onClick={() => download(d.value)}
                  className="flex w-full cursor-pointer flex-col gap-0.5 rounded px-3 py-2 text-left hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-wait disabled:opacity-60"
                >
                  <span className="text-sm font-semibold text-fg">{d.label}</span>
                  <span className="text-xs leading-4 text-fg-3">{d.description}</span>
                </button>
              ))}
            </Disclosure>
          )}
        </div>
      </header>

      {notice.text && (
        <div role={notice.tone === "error" ? "alert" : "status"} className={`animate-dialog-in flex items-start gap-2 rounded border px-4 py-3 text-sm font-semibold ${notice.tone === "error" ? "border-live/25 bg-danger-soft text-live" : "border-primary/25 bg-primary-soft text-primary-text"}`}>
          <Icon name={notice.tone === "error" ? "alert" : "check"} size="sm" className="mt-px" />
          <span className="flex-1">{notice.text}</span>
          <button type="button" onClick={() => setNotice({ text: "", tone: "ok" })} aria-label="Dismiss" className="cursor-pointer rounded opacity-70 hover:opacity-100"><Icon name="close" size="sm" /></button>
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Chips label="Period" size="s" value={preset} options={PRESETS.map(({ value, label }) => ({ value, label }))} onChange={(v) => { setPreset(v); setCustomError(""); }} />
          {a && <p className="text-[13px] text-fg-2">{fmt(a.range.from, { day: "numeric", month: "short", year: "numeric" })} – {fmt(a.range.to, { day: "numeric", month: "short", year: "numeric" })} · {a.range.days} days</p>}
        </div>
        {preset === "custom" && (
          <form onSubmit={applyCustom} noValidate className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[repeat(2,minmax(0,200px))_auto]">
            <Input label="From" type="date" max={custom.to} value={custom.from} onChange={(e) => { setCustom((c) => ({ ...c, from: e.target.value })); setCustomError(""); }} />
            <Input label="To" type="date" value={custom.to} onChange={(e) => { setCustom((c) => ({ ...c, to: e.target.value })); setCustomError(""); }} error={customError} />
            <Button type="submit" size="s" className="sm:mt-[25px]">Apply</Button>
          </form>
        )}
      </div>

      {state.error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded border border-live/25 bg-danger-soft px-4 py-3 text-sm font-semibold text-live">
          <Icon name="alert" size="sm" />
          <span className="flex-1">{a ? "Couldn't refresh: showing the last figures received. " : ""}{adminErrorText(state.error, "We couldn't load the analytics.")}</span>
          <Button size="s" variant="outline" onClick={() => setTick((t) => t + 1)}>Try again</Button>
        </div>
      )}

      {!a ? (
        loading && (
          <div role="status" aria-label="Loading analytics" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => <div key={i} className="h-[124px] animate-pulse rounded-md bg-surface-2 motion-reduce:animate-none" />)}
          </div>
        )
      ) : (
        <div className={`flex flex-col gap-5 transition-opacity ${loading ? "opacity-70" : ""}`} aria-busy={loading}>
          <section aria-label="Right now" className="grid grid-cols-2 gap-3 rounded-md border border-line bg-surface p-4 sm:grid-cols-3 xl:grid-cols-6">
            {[
              { label: "Studying now", value: a.snapshot.studyingNow, live: true },
              { label: "Students", value: a.snapshot.totalStudents },
              { label: "Verified", value: a.snapshot.verifiedStudents, hint: a.snapshot.totalStudents ? `${Math.round((a.snapshot.verifiedStudents / a.snapshot.totalStudents) * 100)}%` : null },
              { label: "To verify", value: a.snapshot.pendingVerifications, href: "/admin/users", perm: "registrations.review" },
              { label: "Upcoming sessions", value: a.snapshot.upcomingSessions },
              { label: "Open feedback", value: a.snapshot.openFeedback, href: "/admin/announcements#feedback", perm: "feedback.view" },
            ].map((s) => (
              <div key={s.label} className="flex flex-col gap-0.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-fg-3">
                  {s.live && <span aria-hidden="true" className="size-[7px] animate-pulse rounded-full bg-success motion-reduce:animate-none" />}
                  {s.label}
                </p>
                <p className="text-xl font-extrabold tabular-nums text-fg">
                  {s.href && hasPermission(user, s.perm) ? <a href={s.href} className="hover:text-primary-text hover:underline">{fmtNum(s.value)}</a> : fmtNum(s.value)}
                  {s.hint && <span className="ml-1.5 text-xs font-semibold text-fg-3">{s.hint}</span>}
                </p>
              </div>
            ))}
          </section>

          <section aria-label="Statistics" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {METRICS.map((m) => (
              <MetricCard
                key={m.key}
                icon={m.icon}
                label={m.label}
                tint={m.tint}
                value={value(m)}
                metric={a.metrics[m.key]}
                hint={m.key === "attendance" && perSession != null ? `${perSession} per session` : null}
              />
            ))}
          </section>

          <section aria-label="Trend" className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-extrabold text-fg">
                {metricDef.label} <span className="text-[13px] font-semibold text-fg-3">per {a.range.granularity}</span>
              </h2>
              <Chips label="Chart type" size="s" value={shape} options={[{ value: "bar", label: "Bars" }, { value: "area", label: "Area" }]} onChange={setShape} />
            </div>
            <Chips label="Series" size="s" value={metric} options={METRIC_CHIPS} onChange={setMetric} />
            <ActivityBarChart
              key={metric}
              data={points}
              title={`${metricDef.label} per ${a.range.granularity}`}
              variant={shape}
              integer={metric !== "studyHours"}
              format={metricDef.fmt ?? ((v) => fmtNum(v))}
              emptyText="Nothing recorded in this period."
              height={220}
            />
          </section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <BreakdownBars title="Registrations by faculty" rows={b.registrationsByFaculty} />
            <BreakdownBars title="Registrations by level" rows={b.registrationsByLevel} />
            <BreakdownBars title="Sessions created, by status" rows={b.sessionsByStatus.map((r) => ({ ...r, label: cap(r.label) }))} />
            <BreakdownBars title="Resources shared, by kind" rows={b.resourcesByKind.map((r) => ({ ...r, label: KIND[r.label] ?? cap(r.label) }))} />
            <BreakdownBars title="Feedback by type" rows={b.feedbackByType.map((r) => ({ ...r, label: FEEDBACK_TYPES[r.label]?.label ?? cap(r.label) }))} />
            <BreakdownBars title="Feedback by status" rows={b.feedbackByStatus.map((r) => ({ ...r, label: FEEDBACK_STATUS[r.label]?.label ?? cap(r.label) }))} />
          </div>

          <section aria-label="Top modules" className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
            <h2 className="text-sm font-extrabold text-fg">Most active modules</h2>
            {b.topModules.length === 0 ? (
              <p className="py-4 text-center text-[13px] text-fg-3">No session was held in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-fg-3">
                      <th scope="col" className="py-2 pr-4 font-semibold">Module</th>
                      <th scope="col" className="py-2 pr-4 text-right font-semibold">Sessions held</th>
                      <th scope="col" className="py-2 text-right font-semibold">Attendance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.topModules.map((m) => (
                      <tr key={m.code} className="border-b border-line last:border-b-0">
                        <th scope="row" className="py-2 pr-4 font-normal text-fg"><span className="font-mono text-xs text-fg-3">{m.code}</span> {m.name}</th>
                        <td className="py-2 pr-4 text-right font-bold tabular-nums text-fg">{fmtNum(m.sessions)}</td>
                        <td className="py-2 text-right font-bold tabular-nums text-fg">{fmtNum(m.attendance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
