/**
 * Small building blocks shared by the admin list pages (announcements, feedback, sign-ins, resources, reports):
 * tabs, filter fields, pagination, loading / empty / error states (hooks and helpers: adminHooks.js). Same look as
 * the change log and the Study With Me pages.
 */
import Button from "../../Components/uiC/Button.jsx";
import Dropdown from "../../Components/uiC/Dropdown.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import { adminErrorText } from "./students/format.js";



export function Tabs({ label, tabs, value, onChange }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex w-fit max-w-full gap-1 overflow-x-auto rounded-md bg-surface-2 p-1">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={`flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded px-4 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 ${
            value === t.key ? "bg-surface text-fg shadow-sm" : "text-fg-2 hover:text-fg"
          }`}
        >
          {t.icon && <Icon name={t.icon} size="sm" />}
          {t.label}
          {t.badge ? <span className="rounded-full bg-warn px-1.5 py-0.5 text-[11px] leading-none text-white dark:text-ink">{t.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Pill filters with counts: [{ value, label, count? }]. */
export function CountChips({ label, options, value, onChange }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 ${
            value === o.value ? "border-primary bg-primary-soft text-primary-text" : "border-line-strong bg-surface text-fg-2 hover:text-fg"
          }`}
        >
          {o.label}
          {o.count != null && <span className="rounded-full bg-surface-2 px-1.5 text-[11px] text-fg-2">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Filter({ label, value, onChange, options, all }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[13px] font-bold leading-[18px] text-fg">{label}</span>
      <Dropdown ariaLabel={label} value={value} onChange={onChange} options={options} placeholder={all} emptyOption />
    </div>
  );
}



export function Pager({ page, pageSize, total, count, loading, onPage, noun = "item" }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = (page - 1) * pageSize + 1;
  return (
    <nav aria-label="Pagination" className="flex flex-col items-center justify-between gap-3 border-t border-line px-5 py-3.5 text-[13px] text-fg-2 sm:flex-row">
      <p aria-live="polite">
        Showing <b className="text-fg">{first}–{first + count - 1}</b> of <b className="text-fg">{total}</b> {noun}
        {total === 1 ? "" : "s"}
      </p>
      <div className="flex items-center gap-2">
        <Button size="s" variant="outline" disabled={page <= 1 || loading} onClick={() => onPage(page - 1)}>
          <Icon name="chevronLeft" size="sm" /> Previous
        </Button>
        <span className="px-1 font-semibold text-fg">
          {page} / {pages}
        </span>
        <Button size="s" variant="outline" disabled={page >= pages || loading} onClick={() => onPage(page + 1)}>
          Next <Icon name="chevronRight" size="sm" />
        </Button>
      </div>
    </nav>
  );
}

export function ErrorState({ error, fallback, onRetry }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-5 py-14 text-center text-sm text-fg-2">
      <Icon name="warning" size="lg" className="text-warn" />
      <p>{adminErrorText(error, fallback)}</p>
      {onRetry && (
        <Button size="s" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({ icon, title, hint }) {
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-14 text-center">
      <Icon name={icon} size="lg" className="text-fg-3" />
      <p className="text-sm font-semibold text-fg">{title}</p>
      {hint && <p className="text-[13px] text-fg-3">{hint}</p>}
    </div>
  );
}

export function ListSkeleton({ label, rows = 6 }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col divide-y divide-line">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-start gap-3.5 px-5 py-4">
          <span className="size-9 shrink-0 animate-pulse rounded-full bg-surface-2" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3.5 w-2/3 animate-pulse rounded bg-surface-2" />
            <span className="h-3 w-1/3 animate-pulse rounded bg-surface-2" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** A short success / error line above a list (auto-cleared by the caller). */
export function Notice({ notice, onClose }) {
  if (!notice?.text) return null;
  const ok = notice.tone !== "error";
  return (
    <div
      role={ok ? "status" : "alert"}
      className={`flex items-start gap-2 rounded-md border px-4 py-3 text-sm font-semibold ${
        ok ? "border-success/30 bg-success-soft text-success-ink" : "border-live/25 bg-danger-soft text-live"
      }`}
    >
      <Icon name={ok ? "check" : "alert"} size="sm" className="mt-px" />
      <span className="flex-1">{notice.text}</span>
      <button type="button" onClick={onClose} aria-label="Dismiss" className="cursor-pointer rounded opacity-70 hover:opacity-100">
        <Icon name="close" size="sm" />
      </button>
    </div>
  );
}

export const Badge = ({ tone, children }) => (
  <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${tone}`}>{children}</span>
);

