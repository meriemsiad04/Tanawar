import { useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import AdminDialog from "../../Components/sharedC/AdminDialog.jsx";
import { REPORT_STATUSES, decideReport, listReports } from "../../services/reportsService.js";
import { adminErrorText } from "./students/format.js";
import { Badge, CountChips, EmptyState, ErrorState, Filter, ListSkeleton, Notice, Pager } from "./adminUi.jsx";
import { can, fmtWhen, useAdminList, useDebounced } from "./adminHooks.js";

const TYPES = [
  { value: "student", label: "Students", icon: "user" },
  { value: "session", label: "Sessions", icon: "calendar" },
  { value: "resource", label: "Resources", icon: "file" },
];
const ACCOUNT = { suspended: "Suspended", banned: "Banned", deactivated: "Deactivated" };

/** Where the reported thing can be looked at (and acted on: suspend a student, cancel a session, remove a resource). */
const targetHref = (t) =>
  t.type === "student" ? `/admin/users?student=${encodeURIComponent(t.id)}`
  : t.type === "session" ? `/admin/sessions?session=${encodeURIComponent(t.id)}`
  : t.type === "resource" ? `/admin/resources`
  : null;

/**
 * Admin: Reports & Moderation (/admin/reports). What students reported (another student, a session, a resource), open
 * ones first. Look at the target (its page has the actions: suspend, cancel, remove), then resolve or dismiss the report
 * with a note. Every decision is in the change log. Backend: backend/src/moderation/reports.js.
 */
export default function ReportsP() {
  const handle = can("reports.handle");
  const [query, setQuery] = useState("");
  const q = useDebounced(query);
  const [status, setStatus] = useState("open");
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);
  const list = useAdminList(listReports, { q, status, type, page });
  const [deciding, setDeciding] = useState(null); // { report, decision }
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const data = list.data;
  const items = data?.items ?? [];
  const counts = data?.counts ?? {};
  const reset = (set) => (v) => {
    set(v);
    setPage(1);
  };

  const decide = async (note) => {
    const { report, decision } = deciding;
    setBusy(true);
    try {
      await decideReport(report.id, decision, note);
      setNotice({ text: decision === "resolve" ? "Report resolved." : "Report dismissed." });
      setDeciding(null);
      list.reload();
    } catch (err) {
      setNotice({ text: adminErrorText(err, "That didn't work. Please try again."), tone: "error" });
      setDeciding(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Reports & Moderation</h1>
        <p className="text-sm leading-5 text-fg-2">
          What students reported. Open the target to act on it (suspend, cancel, remove), then resolve or dismiss the report.
        </p>
      </header>

      <Notice notice={notice} onClose={() => setNotice(null)} />

      <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] md:items-end">
          <Input label="Search" icon="search" type="search" placeholder="Reporter, target, details…" value={query} onChange={(e) => reset(setQuery)(e.target.value)} />
          <Filter label="About" value={type} onChange={reset(setType)} options={TYPES} all="Everything" />
        </div>
        <CountChips
          label="Status"
          value={status}
          onChange={reset(setStatus)}
          options={[
            ...Object.entries(REPORT_STATUSES).map(([value, s]) => ({ value, label: s.label, count: counts[value] ?? 0 })),
            { value: "", label: "All" },
          ]}
        />
      </div>

      <section aria-busy={list.loading} className="overflow-hidden rounded-md border border-line bg-surface">
        {!data && list.loading ? (
          <ListSkeleton label="Loading reports" />
        ) : list.error && !data ? (
          <ErrorState error={list.error} fallback="We couldn't load the reports." onRetry={list.reload} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="flag"
            title={status === "open" && !q && !type ? "Nothing to review." : "No report matches these filters."}
            hint="Students report a profile, a session or a resource with the flag button."
          />
        ) : (
          <div className={`transition-opacity ${list.loading ? "opacity-60" : ""}`}>
            <ul className="divide-y divide-line">
              {items.map((r) => {
                const t = TYPES.find((x) => x.value === r.target.type);
                const href = targetHref(r.target);
                return (
                  <li key={r.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-start">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-danger-soft text-live">
                      <Icon name={t?.icon ?? "flag"} size="sm" />
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <p className="flex flex-wrap items-center gap-2 text-sm">
                        <b className="text-fg">{r.reason}</b>
                        <span className="text-fg-3">·</span>
                        <span className="text-fg-2">{t?.label.replace(/s$/, "") ?? "Content"}:</span>
                        {href ? (
                          <a href={href} className="font-bold text-primary-text hover:underline">
                            {r.target.label}
                          </a>
                        ) : (
                          <b className="text-fg">{r.target.label}</b>
                        )}
                        {ACCOUNT[r.target.accountStatus] && <Badge tone="bg-danger-soft text-live">{ACCOUNT[r.target.accountStatus]}</Badge>}
                        <Badge tone={REPORT_STATUSES[r.status]?.tone}>{REPORT_STATUSES[r.status]?.label ?? r.status}</Badge>
                      </p>
                      {r.details && <p className="rounded border-l-[3px] border-line-strong bg-surface-2/70 px-3 py-2 text-[13px] leading-5 text-fg-2">“{r.details}”</p>}
                      <p className="text-xs text-fg-3">
                        Reported by {r.reporter.fullName} ({r.reporter.matricule}) · {fmtWhen(r.createdAt)}
                        {r.handledAt && ` · ${REPORT_STATUSES[r.status]?.label.toLowerCase()} by ${r.handledBy ?? "an operator"} ${fmtWhen(r.handledAt)}`}
                      </p>
                      {r.note && <p className="text-xs text-fg-2">Note: {r.note}</p>}
                    </div>
                    {handle && r.status === "open" && (
                      <div className="flex shrink-0 gap-2">
                        <Button size="s" onClick={() => setDeciding({ report: r, decision: "resolve" })}>
                          <Icon name="check" size="sm" /> Resolve
                        </Button>
                        <Button size="s" variant="outline" onClick={() => setDeciding({ report: r, decision: "dismiss" })}>
                          Dismiss
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} count={items.length} loading={list.loading} onPage={setPage} noun="report" />
          </div>
        )}
      </section>

      {deciding && <DecisionDialog deciding={deciding} busy={busy} onCancel={() => setDeciding(null)} onConfirm={decide} />}
    </>
  );
}

function DecisionDialog({ deciding, busy, onCancel, onConfirm }) {
  const [note, setNote] = useState("");
  const resolve = deciding.decision === "resolve";
  return (
    <AdminDialog
      title={resolve ? "Resolve this report?" : "Dismiss this report?"}
      subtitle={`${deciding.report.reason} · ${deciding.report.target.label}`}
      onClose={onCancel}
      busy={busy}
      width="max-w-[460px]"
      footer={
        <>
          <Button size="s" variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button size="s" onClick={() => onConfirm(note)} disabled={busy}>
            {busy ? "Saving…" : resolve ? "Resolve" : "Dismiss"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm leading-5 text-fg-2">
          {resolve
            ? "Use this once you dealt with it (warned, suspended, cancelled or removed). The action itself is done from the target's page."
            : "Use this when the report doesn't call for any action."}
        </p>
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold text-fg">
            Note <span className="font-normal text-fg-3">(optional, kept in the change log)</span>
          </span>
          <textarea
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="resize-y rounded-[10px] border border-line-strong bg-surface p-3 text-sm leading-5 text-fg outline-none focus-visible:ring-4 focus-visible:ring-primary/30"
          />
        </label>
      </div>
    </AdminDialog>
  );
}
