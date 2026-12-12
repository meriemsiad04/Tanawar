import Icon from "../../../Components/uiC/Icon.jsx";
import { change, fmtNum } from "../../../services/adminAnalyticsService.js";

const TONES = {
  up: "bg-success-soft text-success-ink",
  down: "bg-danger-soft text-live",
  flat: "bg-surface-2 text-fg-2",
};

/** "vs previous period" chip: ▲ +12% / ▼ −5%. More is not always good (e.g. feedback), so it stays neutral-green/red by direction only. */
export function Change({ metric }) {
  const c = change(metric);
  if (!c) return null;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${TONES[c.direction]}`} title={`Previous period: ${fmtNum(metric.previous)}`}>
      {c.direction !== "flat" && <Icon name={c.direction === "up" ? "arrowUp" : "arrowDown"} size="sm" className="!size-3" />}
      {c.text}
      <span className="sr-only"> compared with the previous period ({fmtNum(metric.previous)})</span>
    </span>
  );
}

/** One statistic: icon tile, big number, label, change versus the previous period. */
export function MetricCard({ icon, label, value, metric, hint, tint = "bg-accent-soft text-accent-ink" }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <span className={`flex size-9 items-center justify-center rounded-[10px] ${tint}`}><Icon name={icon} size="sm" /></span>
        {metric && <Change metric={metric} />}
      </div>
      <p className="mt-1 text-2xl font-extrabold leading-8 tracking-[-0.01em] tabular-nums text-fg">{value}</p>
      <p className="text-[13px] leading-[19px] text-fg-2">{label}</p>
      {hint && <p className="text-xs leading-4 text-fg-3">{hint}</p>}
    </div>
  );
}

/** Horizontal bars for a category breakdown: [{ label, value }]. A list with real numbers, so it reads without the bars. */
export function BreakdownBars({ title, rows, empty = "Nothing in this period." }) {
  const total = rows.reduce((n, r) => n + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section aria-label={title} className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
      <h3 className="text-sm font-extrabold text-fg">{title}</h3>
      {rows.length === 0 ? (
        <p className="py-4 text-center text-[13px] text-fg-3">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {rows.map((r) => (
            <li key={r.label} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate text-fg-2">{r.label}</span>
                <span className="shrink-0 font-bold tabular-nums text-fg">
                  {fmtNum(r.value)} <span className="font-normal text-fg-3">{total ? `${Math.round((r.value / total) * 100)}%` : ""}</span>
                </span>
              </div>
              <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-primary" style={{ width: `${(r.value / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
