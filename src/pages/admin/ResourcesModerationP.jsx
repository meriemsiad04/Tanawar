import { useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import AdminDialog from "../../Components/sharedC/AdminDialog.jsx";
import {
  RESOURCE_STATUSES,
  approveResource,
  downloadResource,
  listAdminResources,
  rejectResource,
  removeResource,
} from "../../services/reportsService.js";
import { adminErrorText } from "./students/format.js";
import { Badge, CountChips, EmptyState, ErrorState, Filter, ListSkeleton, Notice, Pager } from "./adminUi.jsx";
import { can, fmtWhen, useAdminList, useDebounced } from "./adminHooks.js";

const KINDS = [
  { value: "file", label: "Files" },
  { value: "link", label: "Links" },
];
const fmtSize = (bytes) => (bytes == null ? "" : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/**
 * Admin: Resources (/admin/resources). Files and links students share in sessions: approve or reject the ones waiting
 * for review (Admin > Settings > "Review resources before publishing"), check reported ones, and remove anything
 * inappropriate for good. Every decision is in the change log. Backend: backend/src/moderation/resources.js.
 */
export default function ResourcesModerationP() {
  const moderate = can("sessions.moderate");
  const download = can("resources.download");
  const [query, setQuery] = useState("");
  const q = useDebounced(query);
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const [reported, setReported] = useState(false);
  const [page, setPage] = useState(1);
  const list = useAdminList(listAdminResources, { q, status, kind, reported: reported ? "true" : "", page });
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [asking, setAsking] = useState(null); // { action: "reject" | "remove", resource }

  const data = list.data;
  const items = data?.items ?? [];
  const counts = data?.counts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  const reset = (set) => (v) => {
    set(v);
    setPage(1);
  };

  const run = async (resource, fn, done) => {
    setBusyId(resource.id);
    try {
      await fn();
      setNotice({ text: done });
      list.reload();
      return true;
    } catch (err) {
      setNotice({ text: adminErrorText(err, "That didn't work. Please try again."), tone: "error" });
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const open = async (r) => {
    if (r.kind === "link") return window.open(r.url, "_blank", "noopener,noreferrer");
    try {
      await downloadResource(r.downloadPath, r.title);
    } catch (err) {
      setNotice({ text: adminErrorText(err, "This file couldn't be downloaded."), tone: "error" });
    }
  };

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Resources</h1>
        <p className="text-sm leading-5 text-fg-2">Files and links shared in sessions: review the waiting ones, check reported ones, remove what doesn't belong.</p>
      </header>

      <Notice notice={notice} onClose={() => setNotice(null)} />

      <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto] md:items-end">
          <Input label="Search" icon="search" type="search" placeholder="Title, uploader, module, session…" value={query} onChange={(e) => reset(setQuery)(e.target.value)} />
          <Filter label="Kind" value={kind} onChange={reset(setKind)} options={KINDS} all="Files and links" />
          <label className="flex h-11 cursor-pointer items-center gap-2 text-[13px] font-bold text-fg">
            <input type="checkbox" checked={reported} onChange={(e) => reset(setReported)(e.target.checked)} className="size-4 accent-primary" />
            Reported only
          </label>
        </div>
        <CountChips
          label="Status"
          value={status}
          onChange={reset(setStatus)}
          options={[
            { value: "", label: "All", count: all },
            ...Object.entries(RESOURCE_STATUSES).map(([value, s]) => ({ value, label: s.label, count: counts[value] ?? 0 })),
          ]}
        />
      </div>

      <section aria-busy={list.loading} className="overflow-hidden rounded-md border border-line bg-surface">
        {!data && list.loading ? (
          <ListSkeleton label="Loading resources" />
        ) : list.error && !data ? (
          <ErrorState error={list.error} fallback="We couldn't load the resources." onRetry={list.reload} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="books"
            title={q || status || kind || reported ? "No resource matches these filters." : "No resources shared yet."}
            hint="Students share files and links inside their sessions."
          />
        ) : (
          <div className={`transition-opacity ${list.loading ? "opacity-60" : ""}`}>
            <ul className="divide-y divide-line">
              {items.map((r) => (
                <li key={r.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary-text">
                    <Icon name={r.kind === "link" ? "link" : r.mimeType?.startsWith("image/") ? "image" : "file"} size="sm" />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 truncate text-[15px] font-bold text-fg">{r.title}</span>
                      <Badge tone={RESOURCE_STATUSES[r.status]?.tone}>{RESOURCE_STATUSES[r.status]?.label ?? r.status}</Badge>
                      {r.openReports > 0 && (
                        <Badge tone="bg-danger-soft text-live">
                          <Icon name="flag" size="sm" className="!size-3" /> {r.openReports} report{r.openReports === 1 ? "" : "s"}
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-fg-3">
                      {r.module} · shared by{" "}
                      <a href={`/admin/users?student=${encodeURIComponent(r.uploader.id)}`} className="font-semibold text-fg-2 hover:underline">
                        {r.uploader.fullName}
                      </a>{" "}
                      ({r.uploader.matricule})
                      {r.session && (
                        <>
                          {" "}in{" "}
                          <a href={`/admin/sessions?session=${encodeURIComponent(r.session.id)}`} className="font-semibold text-fg-2 hover:underline">
                            {r.session.title}
                          </a>
                        </>
                      )}{" "}
                      · {fmtWhen(r.createdAt)}
                      {r.sizeBytes ? ` · ${fmtSize(r.sizeBytes)}` : ""}
                    </p>
                    {r.status === "rejected" && r.rejectionReason && <p className="text-xs text-live">Rejected: “{r.rejectionReason}”</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {(r.kind === "link" || download) && (
                      <Button size="s" variant="outline" onClick={() => open(r)}>
                        <Icon name={r.kind === "link" ? "external" : "download"} size="sm" /> {r.kind === "link" ? "Open" : "Download"}
                      </Button>
                    )}
                    {moderate && r.status === "pending" && (
                      <>
                        <Button size="s" disabled={busyId === r.id} onClick={() => run(r, () => approveResource(r.id), `“${r.title}” is published.`)}>
                          <Icon name="check" size="sm" /> Approve
                        </Button>
                        <Button size="s" variant="outline" disabled={busyId === r.id} onClick={() => setAsking({ action: "reject", resource: r })}>
                          Reject
                        </Button>
                      </>
                    )}
                    {moderate && (
                      <Button size="s" variant="outline" disabled={busyId === r.id} onClick={() => setAsking({ action: "remove", resource: r })} aria-label={`Remove ${r.title}`}>
                        <Icon name="trash" size="sm" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} count={items.length} loading={list.loading} onPage={setPage} noun="resource" />
          </div>
        )}
      </section>

      {asking && (
        <ReasonDialog
          title={asking.action === "reject" ? "Reject this resource?" : "Remove this resource for good?"}
          message={
            asking.action === "reject"
              ? `“${asking.resource.title}” won't be published. ${asking.resource.uploader.fullName} sees your reason.`
              : `“${asking.resource.title}” and its file are deleted. Open reports about it are closed.`
          }
          min={asking.action === "reject" ? 3 : 10}
          confirmLabel={asking.action === "reject" ? "Reject" : "Remove"}
          busy={busyId === asking.resource.id}
          onCancel={() => setAsking(null)}
          onConfirm={async (reason) => {
            const r = asking.resource;
            const ok =
              asking.action === "reject"
                ? await run(r, () => rejectResource(r.id, reason), `“${r.title}” was rejected.`)
                : await run(r, () => removeResource(r.id, reason), `“${r.title}” was removed.`);
            if (ok) setAsking(null);
          }}
        />
      )}
    </>
  );
}

/** Confirmation that needs a written reason (kept in the change log). */
export function ReasonDialog({ title, message, min, confirmLabel, busy, onCancel, onConfirm }) {
  const [reason, setReason] = useState("");
  const short = reason.trim().length < min;
  return (
    <AdminDialog
      title={title}
      onClose={onCancel}
      busy={busy}
      width="max-w-[460px]"
      footer={
        <>
          <Button size="s" variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button size="s" variant="danger" onClick={() => onConfirm(reason.trim())} disabled={busy || short}>
            {busy ? "Working…" : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm leading-5 text-fg-2">{message}</p>
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold text-fg">
            Reason <span className="font-normal text-fg-3">({min} characters at least)</span>
          </span>
          <textarea
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="resize-y rounded-[10px] border border-line-strong bg-surface p-3 text-sm leading-5 text-fg outline-none focus-visible:ring-4 focus-visible:ring-primary/30"
          />
        </label>
      </div>
    </AdminDialog>
  );
}
