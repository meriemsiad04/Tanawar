<<<<<<< HEAD
import { useEffect, useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import Dropdown from "../../Components/uiC/Dropdown.jsx";
import ActivityBarChart from "../../Components/sharedC/ActivityBarChart.jsx";
import { BREAKDOWNS, EXPORTS, METRICS, exportAnalytics, getAnalytics } from "../../services/adminAnalyticsService.js";
import { adminErrorText } from "./students/format.js";
import { CountChips, ErrorState, Notice } from "./adminUi.jsx";
import { can } from "./adminHooks.js";

const DAY = 86_400_000;
const localDay = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const daysAgo = (n) => localDay(new Date(Date.now() - n * DAY));
const PRESETS = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "12 months" },
  { value: "custom", label: "Custom" },
];
const fmt = (v, decimals = 0) =>
  v == null ? "—" : Number(v).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: decimals });
const shortDate = (iso, granularity) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, granularity === "month" ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });

/**
 * Admin: Analytics (/admin/analytics). Where the platform stands now, what happened in a period compared with the
 * period before, the trend of one metric, breakdowns, the most active modules, and CSV exports (each one is recorded in
 * the change log). Numbers come straight from the database on each load (backend/src/admin/analytics.js).
 */
export default function AnalyticsP() {
  const [preset, setPreset] = useState("30");
  const [custom, setCustom] = useState({ from: daysAgo(29), to: daysAgo(0) });
  const range = preset === "custom" ? custom : { from: daysAgo(Number(preset) - 1), to: daysAgo(0) };
  const [metric, setMetric] = useState("registrations");
  const [result, setResult] = useState({ key: null, data: null, error: null });
  const [tick, setTick] = useState(0);
  const [exporting, setExporting] = useState("");
  const [dataset, setDataset] = useState("overview");
  const [notice, setNotice] = useState(null);

  const key = JSON.stringify([range.from, range.to, tick]);
  useEffect(() => {
    let active = true;
    const [from, to] = JSON.parse(key);
    getAnalytics({ from, to }).then(
      (data) => active && setResult({ key, data, error: null }),
      (error) => active && setResult((r) => ({ key, data: r.data, error })),
    );
    return () => {
      active = false;
    };
  }, [key]);

  const loading = result.key !== key;
  const data = result.data;
  const granularity = data?.range.granularity ?? "day";
  const chosen = METRICS.find((m) => m.key === metric);
  const chart = (data?.series ?? []).map((p) => ({
    label: shortDate(p.date, granularity),
    long: `${granularity === "day" ? "" : `${granularity === "week" ? "Week" : "Month"} of `}${new Date(`${p.date}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}`,
    value: Number(p[metric] ?? 0),
  }));

  const runExport = async () => {
    setExporting(dataset);
    setNotice(null);
    try {
      await exportAnalytics(dataset, data?.range ?? range);
      setNotice({ text: "Export downloaded. It is recorded in the change log." });
    } catch (err) {
      setNotice({ text: adminErrorText(err, "We couldn't export this data."), tone: "error" });
    } finally {
      setExporting("");
    }
  };

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Analytics</h1>
        <p className="text-sm leading-5 text-fg-2">How TANAWAR is used: registrations, sessions, attendance, study time and feedback.</p>
      </header>

      <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-3">
          <span className="text-[13px] font-bold text-fg">Period</span>
          <CountChips label="Period" value={preset} onChange={setPreset} options={PRESETS} />
          {preset === "custom" && (
            <div className="flex flex-wrap gap-3">
              <Input label="From" type="date" max={custom.to} value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
              <Input label="To" type="date" min={custom.from} max={daysAgo(0)} value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
            </div>
          )}
        </div>
        {can("analytics.export") && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-64">
              <span className="mb-1.5 block text-[13px] font-bold text-fg">Export to CSV</span>
              <Dropdown ariaLabel="Data to export" value={dataset} onChange={setDataset} options={EXPORTS} />
            </div>
            <Button size="m" variant="outline" onClick={runExport} disabled={!data || Boolean(exporting)}>
              <Icon name="download" size="sm" /> {exporting ? "Exporting…" : "Download"}
            </Button>
          </div>
        )}
      </div>

      <Notice notice={notice} onClose={() => setNotice(null)} />

      {!data && loading ? (
        <div role="status" aria-label="Loading analytics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-md bg-surface-2" />
          ))}
        </div>
      ) : result.error && !data ? (
        <section className="rounded-md border border-line bg-surface">
          <ErrorState error={result.error} fallback="We couldn't load the analytics." onRetry={() => setTick((t) => t + 1)} />
        </section>
      ) : data ? (
        <div className={`flex flex-col gap-5 transition-opacity ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          {result.error && (
            <p role="alert" className="text-[13px] font-semibold text-live">
              {adminErrorText(result.error, "We couldn't load this period.")}
            </p>
          )}

          <section aria-label="Right now" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {[
              ["Students", data.snapshot.totalStudents, "users"],
              ["Verified", data.snapshot.verifiedStudents, "verified"],
              ["Waiting for review", data.snapshot.pendingVerifications, "hourglass"],
              ["Upcoming sessions", data.snapshot.upcomingSessions, "calendar"],
              ["Studying now", data.snapshot.studyingNow, "lamp"],
              ["Open feedback", data.snapshot.openFeedback, "inbox"],
            ].map(([label, value, icon]) => (
              <div key={label} className="flex flex-col gap-1 rounded-md border border-line bg-surface px-4 py-3">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-fg-3">
                  <Icon name={icon} size="sm" className="!size-3.5" /> {label}
                </span>
                <span className="text-xl font-extrabold text-fg">{fmt(value)}</span>
=======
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
>>>>>>> d4dd051 (language switcher fixes)
              </div>
            ))}
          </section>

<<<<<<< HEAD
          <section aria-label="This period" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {METRICS.map((m) => {
              const { value, previous } = data.metrics[m.key] ?? {};
              const delta = previous ? Math.round(((value - previous) / previous) * 100) : null;
              const selectable = m.series;
              const selected = metric === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  disabled={!selectable}
                  aria-pressed={selectable ? selected : undefined}
                  onClick={() => setMetric(m.key)}
                  className={`flex flex-col gap-2 rounded-md border bg-surface p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 ${
                    selected ? "border-primary" : "border-line"
                  } ${selectable ? "cursor-pointer hover:border-primary/60" : "cursor-default"}`}
                >
                  <span className="flex items-center gap-2 text-[13px] font-bold text-fg-2">
                    <span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary-text">
                      <Icon name={m.icon} size="sm" />
                    </span>
                    {m.label}
                  </span>
                  <span className="text-2xl font-extrabold text-fg">{fmt(value, m.decimals)}</span>
                  <span className="text-xs text-fg-3">
                    {previous == null ? "" : `${fmt(previous, m.decimals)} the period before`}
                    {delta != null && (
                      <b className={`ml-1.5 ${delta > 0 ? "text-success-ink" : delta < 0 ? "text-live" : "text-fg-2"}`}>
                        {delta > 0 ? "+" : ""}
                        {delta}%
                      </b>
                    )}
                  </span>
                </button>
              );
            })}
          </section>

          <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[15px] font-extrabold text-fg">{chosen?.label} per {granularity}</h2>
              <span className="text-xs text-fg-3">
                {new Date(`${data.range.from}T00:00:00`).toLocaleDateString()} – {new Date(`${data.range.to}T00:00:00`).toLocaleDateString()} · pick a
                card above to change the chart
              </span>
            </div>
            <ActivityBarChart
              data={chart}
              title={`${chosen?.label} per ${granularity}`}
              format={(v) => fmt(v, chosen?.decimals)}
              integer={!chosen?.decimals}
              variant={chart.length > 45 ? "area" : "bar"}
              emptyText="Nothing in this period."
=======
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
>>>>>>> d4dd051 (language switcher fixes)
              height={220}
            />
          </section>

<<<<<<< HEAD
          <div className="grid gap-4 lg:grid-cols-2">
            {BREAKDOWNS.map((b) => (
              <Breakdown key={b.key} title={b.label} rows={data.breakdowns[b.key] ?? []} />
            ))}
          </div>

          <section className="overflow-hidden rounded-md border border-line bg-surface">
            <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-extrabold text-fg">Most active modules</h2>
            {data.breakdowns.topModules.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-fg-3">No session was held in this period.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-surface-2 text-left text-xs font-bold uppercase tracking-wide text-fg-3">
                  <tr>
                    <th className="px-5 py-2.5">Module</th>
                    <th className="px-5 py-2.5 text-right">Sessions held</th>
                    <th className="px-5 py-2.5 text-right">Attendance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.breakdowns.topModules.map((m) => (
                    <tr key={m.code}>
                      <td className="px-5 py-2.5">
                        <span className="font-bold text-fg">{m.name}</span> <span className="text-xs text-fg-3">{m.code}</span>
                      </td>
                      <td className="px-5 py-2.5 text-right font-semibold text-fg">{fmt(m.sessions)}</td>
                      <td className="px-5 py-2.5 text-right font-semibold text-fg">{fmt(m.attendance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      ) : null}
    </>
  );
}

const LABELS = {
  in_progress: "In progress", student_card: "Student card", enrollment_certificate: "Certificate of enrollment",
  file: "File", link: "Link", bug: "Bug report",
};
const nice = (label) => LABELS[label] ?? (label ? label.charAt(0).toUpperCase() + label.slice(1).replaceAll("_", " ") : "Unknown");

function Breakdown({ title, rows }) {
  const total = rows.reduce((a, r) => a + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-5">
      <h2 className="flex items-baseline justify-between text-[15px] font-extrabold text-fg">
        {title} <span className="text-xs font-semibold text-fg-3">{fmt(total)} total</span>
      </h2>
      {rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-fg-3">Nothing in this period.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.label ?? "none"} className="flex flex-col gap-1">
              <span className="flex justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate font-semibold text-fg">{nice(r.label)}</span>
                <span className="shrink-0 text-fg-2">
                  {fmt(r.value)} · {Math.round((r.value / Math.max(total, 1)) * 100)}%
                </span>
              </span>
              <span className="h-2 overflow-hidden rounded-full bg-surface-2">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${(r.value / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
=======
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
>>>>>>> d4dd051 (language switcher fixes)
  );
}
