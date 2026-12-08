import { useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import ConfirmDialog from "../../Components/sharedC/ConfirmDialog.jsx";
import { apiRequest } from "../../services/apiClient.js";
import { getSession } from "../../services/authService.js";
import { PERIODS } from "../../services/adminSystemService.js";
import { adminErrorText } from "./students/format.js";
import { Badge, CountChips, EmptyState, ErrorState, Filter, ListSkeleton, Notice, Pager } from "./adminUi.jsx";
import { fmtWhen, useAdminList, useDebounced } from "./adminHooks.js";

/*
 * Sign-ins API (backend/src/system/logins.js, permission students.manage; other operators' sign-ins: super admin):
 *   GET    /admin/logins?q=&role=student|operator&status=active|signed_out|expired&period=&page=
 *          → { items: [{ id, user: { id, fullName, matricule, role }, device, browser, os, ipAddress, signedInAt,
 *                        lastActiveAt, expiresAt, status, current }], total, page, pageSize, counts: { active } }
 *   DELETE /admin/logins/:id                     → 204   409 SELF_ACTION (your own) / INVALID_TRANSITION (already ended)
 *   POST   /admin/logins/sign-out-all { userId } → { signedOut }
 */
const call = (path, options = {}) => apiRequest(path, { ...options, token: getSession()?.token });
const qs = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v != null)).toString();
const listLogins = (filters) => call(`/admin/logins?${qs(filters)}`);

const STATUSES = {
  active: { label: "Signed in", tone: "bg-success-soft text-success-ink" },
  signed_out: { label: "Signed out", tone: "bg-surface-2 text-fg-2" },
  expired: { label: "Expired", tone: "bg-warn-soft text-warn" },
};
const ROLES = [
  { value: "student", label: "Students" },
  { value: "operator", label: "Operators" },
];
const DEVICE_ICONS = { desktop: "monitor", phone: "phone", tablet: "tablet" };

/**
 * Admin: Sign-ins (/admin/logins). Every signed-in device (one per sign-in), newest first, with a forced sign-out for
 * one device or every device of an account (e.g. a lost phone or a shared computer). Each sign-out is logged.
 */
export default function LoginsP() {
  const [query, setQuery] = useState("");
  const q = useDebounced(query);
  const [status, setStatus] = useState("active");
  const [role, setRole] = useState("");
  const [period, setPeriod] = useState("");
  const [page, setPage] = useState(1);
  const list = useAdminList(listLogins, { q, status, role, period, page });
  const [confirm, setConfirm] = useState(null); // { kind: "one" | "all", login }
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const data = list.data;
  const items = data?.items ?? [];
  const filter = (set) => (v) => {
    set(v);
    setPage(1);
  };

  const signOut = async () => {
    const { kind, login } = confirm;
    setBusy(true);
    try {
      if (kind === "one") {
        await call(`/admin/logins/${encodeURIComponent(login.id)}`, { method: "DELETE" });
        setNotice({ text: `${login.user.fullName} was signed out of that device.` });
      } else {
        const { signedOut } = await call("/admin/logins/sign-out-all", { method: "POST", body: { userId: login.user.id } });
        setNotice({ text: `${login.user.fullName} was signed out of ${signedOut} device${signedOut === 1 ? "" : "s"}.` });
      }
      list.reload();
    } catch (err) {
      setNotice({ text: adminErrorText(err, "We couldn't sign this device out."), tone: "error" });
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Sign-ins</h1>
        <p className="text-sm leading-5 text-fg-2">
          Every device signed in to TANAWAR. Sign one out, or every device of an account, if it was lost or shared.
        </p>
      </header>

      <Notice notice={notice} onClose={() => setNotice(null)} />

      <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1.6fr)_repeat(2,minmax(0,1fr))] md:items-end">
          <Input label="Search" icon="search" type="search" placeholder="Name, email or matricule…" value={query} onChange={(e) => filter(setQuery)(e.target.value)} />
          <Filter label="Account" value={role} onChange={filter(setRole)} options={ROLES} all="Everyone" />
          <Filter label="Signed in" value={period} onChange={filter(setPeriod)} options={PERIODS} all="Any time" />
        </div>
        <CountChips
          label="Status"
          value={status}
          onChange={filter(setStatus)}
          options={[
            { value: "active", label: "Signed in", count: data?.counts?.active },
            { value: "signed_out", label: "Signed out" },
            { value: "expired", label: "Expired" },
            { value: "", label: "All" },
          ]}
        />
      </div>

      <section aria-busy={list.loading} className="overflow-hidden rounded-md border border-line bg-surface">
        {!data && list.loading ? (
          <ListSkeleton label="Loading sign-ins" />
        ) : list.error && !data ? (
          <ErrorState error={list.error} fallback="We couldn't load the sign-ins." onRetry={list.reload} />
        ) : items.length === 0 ? (
          <EmptyState icon="key" title="No sign-in matches these filters." hint="Try another status or clear the search." />
        ) : (
          <div className={`transition-opacity ${list.loading ? "opacity-60" : ""}`}>
            <ul className="divide-y divide-line">
              {items.map((l) => (
                <li key={l.id} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-fg-2">
                    <Icon name={DEVICE_ICONS[l.device] ?? "monitor"} size="sm" />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <b className="text-fg">{l.user.fullName}</b>
                      <span className="text-xs text-fg-3">{l.user.matricule}</span>
                      {l.user.role === "operator" && <Badge tone="bg-primary-soft text-primary-text">Operator</Badge>}
                      <Badge tone={STATUSES[l.status]?.tone}>{STATUSES[l.status]?.label ?? l.status}</Badge>
                      {l.current && <Badge tone="bg-highlight/30 text-fg">This device</Badge>}
                    </p>
                    <p className="text-xs text-fg-3">
                      {[l.browser, l.os].filter(Boolean).join(" on ") || "Unknown device"}
                      {l.ipAddress ? ` · ${l.ipAddress}` : ""} · signed in {fmtWhen(l.signedInAt)}
                      {l.lastActiveAt ? ` · last active ${fmtWhen(l.lastActiveAt)}` : ""}
                    </p>
                  </div>
                  {!l.current && (
                    <div className="flex shrink-0 gap-2">
                      {l.status === "active" && (
                        <Button size="s" variant="outline" onClick={() => setConfirm({ kind: "one", login: l })}>
                          <Icon name="logout" size="sm" /> Sign out
                        </Button>
                      )}
                      <Button size="s" variant="outline" onClick={() => setConfirm({ kind: "all", login: l })}>
                        All devices
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} count={items.length} loading={list.loading} onPage={setPage} noun="sign-in" />
          </div>
        )}
      </section>

      {confirm && (
        <ConfirmDialog
          title={confirm.kind === "one" ? "Sign out this device?" : `Sign ${confirm.login.user.fullName} out everywhere?`}
          message={
            confirm.kind === "one"
              ? `${confirm.login.user.fullName} will have to sign in again on ${confirm.login.browser || "this device"}.`
              : "Every device of this account is signed out at once. They can sign in again with their password."
          }
          confirmLabel="Sign out"
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={signOut}
        />
      )}
    </>
  );
}
