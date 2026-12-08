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
              </div>
            ))}
          </section>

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
              height={220}
            />
          </section>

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
  );
}
