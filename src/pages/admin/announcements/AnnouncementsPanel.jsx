import { useEffect, useState } from "react";
import Button from "../../../Components/uiC/Button.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import Input from "../../../Components/uiC/Input.jsx";
import Dropdown from "../../../Components/uiC/Dropdown.jsx";
import ConfirmDialog from "../../../Components/sharedC/ConfirmDialog.jsx";
import {
  CATEGORIES,
  PRIORITIES,
  STATES,
  audienceLabel,
  deleteAnnouncement,
  listAnnouncements,
  publishAnnouncement,
  unpublishAnnouncement,
} from "../../../services/announcementsService.js";
import { adminErrorText, fmtDateTime } from "../students/format.js";
import AnnouncementDialog from "./AnnouncementDialog.jsx";

const STATE_TABS = [{ value: "", label: "All" }, ...Object.entries(STATES).map(([value, s]) => ({ value, label: s.label }))];
const CATEGORY_OPTIONS = Object.entries(CATEGORIES).map(([value, c]) => ({ value, label: c.label }));
const PRIORITY_OPTIONS = Object.entries(PRIORITIES).map(([value, p]) => ({ value, label: p.label }));
const EMPTY = { state: "", category: "", priority: "" };

const Badge = ({ className, icon, children }) => (
  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${className}`}>
    {icon && <Icon name={icon} size="sm" className="!size-3.5" />}
    {children}
  </span>
);

/**
 * The announcements list: filter by state / category / priority / text, create, edit, publish, unpublish, delete.
 * `canManage` only shows or hides the buttons: the server refuses what the operator isn't allowed to do.
 */
export default function AnnouncementsPanel({ canManage, onNotice }) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [filters, setFilters] = useState(EMPTY);
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState({ key: null, data: null, error: null });
  const [editor, setEditor] = useState(null); // { announcement } (null announcement = new)
  const [confirm, setConfirm] = useState(null); // { kind: "delete" | "unpublish", item }
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  const key = JSON.stringify([debounced, filters, page, tick]);
  useEffect(() => {
    let active = true;
    const [q, f, p] = JSON.parse(key);
    listAnnouncements({ q, ...f, page: p }).then(
      (data) => active && setResult({ key, data, error: null }),
      (error) => active && setResult({ key, data: null, error })
    );
    return () => {
      active = false;
    };
  }, [key]);

  const reload = () => setTick((t) => t + 1);
  const loading = result.key !== key;
  const data = result.data;
  const items = data?.items ?? [];
  const pageSize = data?.pageSize ?? 20;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));
  const filtered = Boolean(debounced.trim()) || Boolean(filters.category || filters.priority);
  const setFilter = (name) => (value) => {
    setFilters((f) => ({ ...f, [name]: value }));
    setPage(1);
  };

  const run = async (item, action, done) => {
    setBusyId(item.id);
    try {
      await action(item.id);
      onNotice(done);
    } catch (err) {
      onNotice(adminErrorText(err, "That didn't work. Please try again."), "error");
    }
    setBusyId(null);
    setConfirm(null);
    reload();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {STATE_TABS.map((t) => {
            const active = filters.state === t.value;
            const n = t.value ? data?.counts[t.value] : data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : null;
            return (
              <button
                key={t.value || "all"}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter("state")(t.value)}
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
        {canManage && (
          <Button size="s" onClick={() => setEditor({ announcement: null })}>
            <Icon name="plus" size="sm" /> New announcement
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface p-4 md:grid-cols-[minmax(0,1.6fr)_repeat(2,minmax(0,1fr))_auto] md:items-end">
        <Input label="Search" icon="search" type="search" placeholder="Title or message…" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold leading-[18px] text-fg">Category</span>
          <Dropdown ariaLabel="Category" value={filters.category} onChange={setFilter("category")} options={CATEGORY_OPTIONS} placeholder="All categories" emptyOption />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold leading-[18px] text-fg">Priority</span>
          <Dropdown ariaLabel="Priority" value={filters.priority} onChange={setFilter("priority")} options={PRIORITY_OPTIONS} placeholder="All priorities" emptyOption />
        </div>
        <button
          type="button"
          disabled={!filtered}
          onClick={() => { setFilters((f) => ({ ...EMPTY, state: f.state })); setQuery(""); setPage(1); }}
          className="h-11 cursor-pointer rounded-lg px-2 text-[13px] font-bold text-primary-text hover:underline disabled:invisible focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          Clear
        </button>
      </div>

      <section aria-busy={loading} aria-label="Announcements" className="overflow-hidden rounded-md border border-line bg-surface">
        {!data && loading ? (
          <div role="status" aria-label="Loading announcements" className="flex flex-col divide-y divide-line">
            {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse bg-surface-2/50 motion-reduce:animate-none" />)}
          </div>
        ) : result.error && !loading ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-5 py-14 text-center text-sm text-fg-2">
            <Icon name="warning" size="lg" className="text-warn" />
            <p>{adminErrorText(result.error, "We couldn't load the announcements.")}</p>
            <Button size="s" variant="outline" onClick={reload}>Try again</Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-14 text-center">
            <Icon name="megaphone" size="lg" className="text-fg-3" />
            <p className="text-sm font-semibold text-fg">{filtered || filters.state ? "No announcement matches these filters." : "No announcements yet."}</p>
            <p className="text-[13px] text-fg-3">{canManage && !filtered && !filters.state ? "Write one to reach students on their dashboard." : "Try another search or clear the filters."}</p>
          </div>
        ) : (
          <ul className={`divide-y divide-line transition-opacity ${loading ? "opacity-60" : ""}`}>
            {items.map((a) => {
              const state = STATES[a.state];
              const busy = busyId === a.id;
              return (
                <li key={a.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex min-w-0 flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={state.className} icon={state.icon}>{state.label}</Badge>
                      <Badge className={PRIORITIES[a.priority].className}>{PRIORITIES[a.priority].label}</Badge>
                      <Badge className="bg-accent-soft text-accent-ink" icon={CATEGORIES[a.category].icon}>{CATEGORIES[a.category].label}</Badge>
                    </div>
                    <h3 className="text-[15px] font-extrabold leading-6 text-fg">{a.title}</h3>
                    <p className="line-clamp-2 whitespace-pre-line text-sm leading-5 text-fg-2">{a.body}</p>
                    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-4 text-fg-3">
                      <span className="inline-flex items-center gap-1"><Icon name="users" size="sm" className="!size-3.5" />{audienceLabel(a.audience)} · {a.reach} student{a.reach === 1 ? "" : "s"}</span>
                      {a.publishedAt && <span>Published {fmtDateTime(a.publishedAt)}</span>}
                      <span>{a.expiresAt ? `${a.state === "expired" ? "Expired" : "Expires"} ${fmtDateTime(a.expiresAt)}` : "No expiration"}</span>
                      {a.createdBy && <span>By {a.createdBy}</span>}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Button size="s" variant="outline" disabled={busy} onClick={() => setEditor({ announcement: a })}>
                        <Icon name="pencil" size="sm" /> Edit
                      </Button>
                      {a.state === "live" ? (
                        <Button size="s" variant="outline" disabled={busy} onClick={() => setConfirm({ kind: "unpublish", item: a })}>
                          <Icon name="eyeOff" size="sm" /> Unpublish
                        </Button>
                      ) : (
                        <Button size="s" disabled={busy || a.state === "expired"} title={a.state === "expired" ? "Edit the expiration first" : undefined} onClick={() => run(a, publishAnnouncement, "Announcement published to students.")}>
                          {busy ? <Icon name="loader" size="sm" className="animate-spin" /> : <Icon name="megaphone" size="sm" />} Publish
                        </Button>
                      )}
                      <Button size="s" variant="outline" disabled={busy} aria-label={`Delete ${a.title}`} className="!text-live hover:!bg-danger-soft" onClick={() => setConfirm({ kind: "delete", item: a })}>
                        <Icon name="trash" size="sm" />
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {data && data.total > pageSize && (
        <nav aria-label="Pagination" className="flex items-center justify-between gap-3 text-sm text-fg-2">
          <span>Page {page} of {pages} · {data.total} announcements</span>
          <div className="flex gap-2">
            <Button size="s" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <Button size="s" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </nav>
      )}

      {editor && (
        <AnnouncementDialog
          announcement={editor.announcement}
          facets={data?.facets}
          onClose={() => setEditor(null)}
          onSaved={(saved, message) => {
            setEditor(null);
            onNotice(message);
            reload();
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.kind === "delete" ? "Delete this announcement?" : "Unpublish this announcement?"}
          message={
            confirm.kind === "delete"
              ? `“${confirm.item.title}” is removed for good, from the dashboard of every student. This can't be undone.`
              : `“${confirm.item.title}” disappears from student dashboards. You can publish it again later.`
          }
          confirmLabel={confirm.kind === "delete" ? "Delete" : "Unpublish"}
          tone={confirm.kind === "delete" ? "danger" : "primary"}
          busy={busyId === confirm.item.id}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            confirm.kind === "delete"
              ? run(confirm.item, deleteAnnouncement, "Announcement deleted.")
              : run(confirm.item, unpublishAnnouncement, "Announcement unpublished.")
          }
        />
      )}
    </div>
  );
}
