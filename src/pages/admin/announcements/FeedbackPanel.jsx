import { useEffect, useState } from "react";
import Button from "../../../Components/uiC/Button.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import Input from "../../../Components/uiC/Input.jsx";
import Dropdown from "../../../Components/uiC/Dropdown.jsx";
import { FEEDBACK_STATUS, FEEDBACK_TYPES, listFeedback } from "../../../services/feedbackService.js";
import { PERIODS } from "../../../services/adminSystemService.js";
import { adminErrorText, fmtDateTime } from "../students/format.js";
import FeedbackDialog from "./FeedbackDialog.jsx";

const STATUS_TABS = [{ value: "", label: "All" }, ...Object.entries(FEEDBACK_STATUS).map(([value, s]) => ({ value, label: s.label }))];
const TYPE_OPTIONS = Object.entries(FEEDBACK_TYPES).map(([value, t]) => ({ value, label: t.label }));
const EMPTY = { status: "", type: "", period: "" };

/** The feedback inbox: filter by status / type / period / text, open one to read it, reply and change its status. */
export default function FeedbackPanel({ canRespond, onNotice, onCount }) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [filters, setFilters] = useState(EMPTY);
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState({ key: null, data: null, error: null });
  const [openId, setOpenId] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  const key = JSON.stringify([debounced, filters, page, tick]);
  useEffect(() => {
    let active = true;
    const [q, f, p] = JSON.parse(key);
    listFeedback({ q, ...f, page: p }).then(
      (data) => {
        if (!active) return;
        setResult({ key, data, error: null });
        onCount?.(data.counts.new + data.counts.in_progress);
      },
      (error) => active && setResult({ key, data: null, error })
    );
    return () => {
      active = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const reload = () => setTick((t) => t + 1);
  const loading = result.key !== key;
  const data = result.data;
  const items = data?.items ?? [];
  const pageSize = data?.pageSize ?? 20;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));
  const filtered = Boolean(debounced.trim()) || Boolean(filters.type || filters.period);
  const setFilter = (name) => (value) => {
    setFilters((f) => ({ ...f, [name]: value }));
    setPage(1);
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Status" className="flex flex-wrap gap-2">
        {STATUS_TABS.map((t) => {
          const active = filters.status === t.value;
          const n = t.value ? data?.counts[t.value] : data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : null;
          return (
            <button
              key={t.value || "all"}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter("status")(t.value)}
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 ${
                active ? "bg-primary text-white" : "border border-line-strong bg-surface text-fg-2 hover:bg-surface-2 hover:text-fg"
              }`}
            >
              {t.label}
              {n != null && <span className={`text-xs tabular-nums ${active ? "text-white/80" : "text-fg-3"}`}>{n}</span>}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface p-4 md:grid-cols-[minmax(0,1.6fr)_repeat(2,minmax(0,1fr))_auto] md:items-end">
        <Input label="Search" icon="search" type="search" placeholder="Subject, message, student or matricule…" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold leading-[18px] text-fg">Type</span>
          <Dropdown ariaLabel="Type" value={filters.type} onChange={setFilter("type")} options={TYPE_OPTIONS} placeholder="All types" emptyOption />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold leading-[18px] text-fg">Received</span>
          <Dropdown ariaLabel="Received" value={filters.period} onChange={setFilter("period")} options={PERIODS} placeholder="Any time" emptyOption />
        </div>
        <button
          type="button"
          disabled={!filtered}
          onClick={() => { setFilters((f) => ({ ...EMPTY, status: f.status })); setQuery(""); setPage(1); }}
          className="h-11 cursor-pointer rounded-lg px-2 text-[13px] font-bold text-primary-text hover:underline disabled:invisible focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          Clear
        </button>
      </div>

      <section aria-busy={loading} aria-label="Feedback" className="overflow-hidden rounded-md border border-line bg-surface">
        {!data && loading ? (
          <div role="status" aria-label="Loading feedback" className="flex flex-col divide-y divide-line">
            {[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse bg-surface-2/50 motion-reduce:animate-none" />)}
          </div>
        ) : result.error && !loading ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-5 py-14 text-center text-sm text-fg-2">
            <Icon name="warning" size="lg" className="text-warn" />
            <p>{adminErrorText(result.error, "We couldn't load the feedback.")}</p>
            <Button size="s" variant="outline" onClick={reload}>Try again</Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-14 text-center">
            <Icon name="inbox" size="lg" className="text-fg-3" />
            <p className="text-sm font-semibold text-fg">{filtered || filters.status ? "No feedback matches these filters." : "No feedback yet."}</p>
            <p className="text-[13px] text-fg-3">{filtered || filters.status ? "Try another search or clear the filters." : "What students send from the Help page appears here."}</p>
          </div>
        ) : (
          <ul className={`divide-y divide-line transition-opacity ${loading ? "opacity-60" : ""}`}>
            {items.map((f) => {
              const type = FEEDBACK_TYPES[f.type];
              const status = FEEDBACK_STATUS[f.status];
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => setOpenId(f.id)}
                    className="flex w-full cursor-pointer flex-col gap-1.5 p-4 text-left transition-colors hover:bg-surface-2/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-primary/30"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-bold text-accent-ink"><Icon name={type.icon} size="sm" className="!size-3.5" />{type.label}</span>
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${status.className}`}><Icon name={status.icon} size="sm" className="!size-3.5" />{status.label}</span>
                      {f.responseCount > 0 && <span className="text-xs text-fg-3">{f.responseCount} repl{f.responseCount === 1 ? "y" : "ies"}</span>}
                    </span>
                    <span className="text-[15px] font-extrabold leading-6 text-fg">{f.subject}</span>
                    <span className="line-clamp-2 whitespace-pre-line text-sm leading-5 text-fg-2">{f.message}</span>
                    <span className="text-xs leading-4 text-fg-3">
                      {f.author.name} · {f.author.matricule}{f.author.faculty && ` · ${f.author.faculty}`}{f.author.level && ` · ${f.author.level}`} · {fmtDateTime(f.createdAt)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {data && data.total > pageSize && (
        <nav aria-label="Pagination" className="flex items-center justify-between gap-3 text-sm text-fg-2">
          <span>Page {page} of {pages} · {data.total} submissions</span>
          <div className="flex gap-2">
            <Button size="s" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <Button size="s" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </nav>
      )}

      {openId && (
        <FeedbackDialog
          id={openId}
          canRespond={canRespond}
          onClose={() => setOpenId(null)}
          onChanged={(message) => {
            onNotice?.(message);
            reload();
          }}
        />
      )}
    </div>
  );
}
