import { useCallback, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import Avatar from "../../Components/uiC/Avatar.jsx";
import { useAsync } from "../../hooks/useAsync.js";
import { useDialog } from "../../hooks/useDialog.js";
import {
  GROUP_ICONS,
  OPERATOR_ROLES,
  OPERATOR_STATUS,
  REASON_MIN,
  getPermissionCatalog,
  inviteOperator,
  listOperators,
  operatorAction,
  systemErrorText,
  updateOperator,
} from "../../services/adminSystemService.js";
import { adminErrorText, fmtDateTime, fmtDay, initialsOf } from "./students/format.js";
import { ErrorLine } from "./sessions/SessionActionDialog.jsx";
import { textareaCls } from "./sessions/sessionFormat.js";

const errorText = (err, fallback) => systemErrorText(err) ?? adminErrorText(err, fallback);

/** Confirmation copy per action. `reason`: required | optional | none. */
const ACTIONS = {
  suspend: {
    title: (n) => `Suspend ${n}?`,
    message: "They're signed out at once and lose access to the admin area until reactivated. Everything they did stays in the change log.",
    confirm: "Suspend operator",
    tone: "warning",
    reason: "required",
    done: (n) => `${n} was suspended.`,
  },
  reactivate: {
    title: (n) => `Reactivate ${n}?`,
    message: "They can sign in to the admin area again with their current role.",
    confirm: "Reactivate",
    tone: "primary",
    reason: "none",
    done: (n) => `${n} is active again.`,
  },
  remove: {
    title: (n) => `Remove ${n}?`,
    message: "They lose admin access for good. Their past actions stay in the change log. To give access back, invite them again.",
    confirm: "Remove operator",
    tone: "danger",
    reason: "optional",
    done: (n) => `${n} no longer has admin access.`,
  },
  revoke: {
    title: (n) => `Revoke ${n}'s invitation?`,
    message: "The invitation link stops working. You can invite them again later.",
    confirm: "Revoke invitation",
    tone: "danger",
    reason: "none",
    done: (n) => `${n}'s invitation was revoked.`,
  },
};

/**
 * Admin: operators (/admin/operators): who can use the admin area, with which role, and what each role may do.
 * Only super admins can invite, change roles, suspend or remove; the server enforces it (docs/system-admin.md).
 */
const loadPage = () => Promise.all([listOperators(), getPermissionCatalog()]);
const STATUS_FILTERS = [["", "All statuses"], ["active", "Active"], ["invited", "Invitation sent"], ["suspended", "Suspended"]];
const selectCls =
  "h-11 rounded-[10px] border border-line-strong bg-surface px-3 text-sm text-fg hover:border-fg-3 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15";

export default function OperatorsP() {
  const { status, data: loaded, error, reload } = useAsync(loadPage);
  const data = loaded?.[0] ?? null;
  const catalog = loaded?.[1] ?? null;
  const [dialog, setDialog] = useState(null); // { kind: "invite" | "edit" | action, op }
  const [notice, setNotice] = useState(null); // { tone, text }
  const [busyId, setBusyId] = useState(null);
  const [filters, setFilters] = useState({ q: "", role: "", status: "" });

  const items = data?.items ?? [];
  const me = items.find((o) => o.id === data?.me) ?? null;
  const manage = data?.canManage === true;
  const needle = filters.q.trim().toLowerCase();
  const sorted = items
    .filter((o) => (!filters.role || o.role === filters.role) && (!filters.status || o.status === filters.status) && (!needle || `${o.fullName} ${o.email}`.toLowerCase().includes(needle)))
    .sort((a, b) => roleRank(a) - roleRank(b) || a.fullName.localeCompare(b.fullName));
  const filtered = Boolean(filters.q || filters.role || filters.status);

  const done = (text, tone = "ok") => {
    setDialog(null);
    setNotice({ tone, text });
    reload();
  };
  const resend = async (op) => {
    setBusyId(op.id);
    try {
      const { emailSent } = (await operatorAction(op.id, "resend")) ?? {};
      setNotice(
        emailSent === false
          ? { tone: "error", text: `A new link was created for ${op.email}, but the email couldn't be sent. Try again in a moment.` }
          : { tone: "ok", text: `A new invitation was sent to ${op.email}. The previous link no longer works.` }
      );
      reload();
    } catch (err) {
      setNotice({ tone: "error", text: errorText(err, "The invitation couldn't be sent.") });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Operators</h1>
          <p className="text-sm leading-5 text-fg-2">The people who run TANAWAR: invite them, choose their role and permissions, and suspend or remove access.</p>
        </div>
        {manage && catalog && (
          <Button size="m" onClick={() => setDialog({ kind: "invite" })} aria-haspopup="dialog">
            <Icon name="userPlus" size="sm" /> Invite operator
          </Button>
        )}
      </header>

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-start gap-2 rounded border px-4 py-3 text-sm font-semibold ${
            notice.tone === "error" ? "border-live/25 bg-danger-soft text-live" : "border-primary/25 bg-primary-soft text-primary-text"
          }`}
        >
          <Icon name={notice.tone === "error" ? "alert" : "check"} size="sm" className="mt-px" />
          <span className="flex-1">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="cursor-pointer rounded opacity-70 hover:opacity-100">
            <Icon name="close" size="sm" />
          </button>
        </div>
      )}

      {status === "ready" && me && !manage && (
        <p className="flex items-start gap-2 rounded border border-line bg-surface px-4 py-3 text-sm text-fg-2">
          <Icon name="lock" size="sm" className="mt-px text-fg-3" />
          You're signed in as {OPERATOR_ROLES[me.role].label.toLowerCase()}. Only the super admin can invite or manage operators.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat icon="userCog" tone="bg-primary-soft text-primary-text" label="Active operators" value={status === "ready" ? data.counts.active : null} />
        <Stat icon="mail" tone="bg-accent-soft text-accent-ink" label="Pending invitations" value={status === "ready" ? data.counts.invited : null} />
        <Stat icon="clock" tone="bg-warn-soft text-warn" label="Suspended" value={status === "ready" ? data.counts.suspended : null} />
      </div>

      <section aria-busy={status === "loading"} className="overflow-hidden rounded-md border border-line bg-surface">
        <div className="flex flex-col gap-3 border-b border-line px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="text-base font-extrabold text-fg">Team</h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input aria-label="Search operators" icon="search" placeholder="Search name or email" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} className="sm:w-60" />
            <select aria-label="Filter by role" value={filters.role} onChange={(e) => setFilters({ ...filters, role: e.target.value })} className={selectCls}>
              <option value="">All roles</option>
              {Object.entries(OPERATOR_ROLES).map(([k, r]) => (
                <option key={k} value={k}>{r.label}</option>
              ))}
            </select>
            <select aria-label="Filter by status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={selectCls}>
              {STATUS_FILTERS.map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </select>
          </div>
        </div>
        {status === "loading" ? (
          <div role="status" aria-label="Loading operators" className="flex flex-col divide-y divide-line">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 px-5 py-4">
                <span className="size-10 animate-pulse rounded-full bg-surface-2" />
                <span className="h-3.5 w-48 animate-pulse rounded bg-surface-2" />
              </div>
            ))}
          </div>
        ) : status === "error" ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-5 py-14 text-center text-sm text-fg-2">
            <Icon name="warning" size="lg" className="text-warn" />
            <p>{errorText(error, "We couldn't load the operators.")}</p>
            <Button size="s" variant="outline" onClick={reload}>Try again</Button>
          </div>
        ) : sorted.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-14 text-center text-sm text-fg-2">
            <Icon name="users" size="lg" className="text-fg-3" />
            <p>{filtered ? "No operator matches these filters." : "There are no operators yet."}</p>
            {filtered && <Button size="s" variant="outline" onClick={() => setFilters({ q: "", role: "", status: "" })}>Clear filters</Button>}
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {sorted.map((op) => {
              const self = op.id === data.me;
              const role = OPERATOR_ROLES[op.role];
              const st = OPERATOR_STATUS[op.status];
              return (
                <li key={op.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:gap-4">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Avatar initials={initialsOf(op.fullName)} size={40} className={op.status === "active" ? "" : "opacity-60"} />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-bold text-fg">{op.fullName}</span>
                        {self && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-bold text-fg-2">You</span>}
                      </span>
                      <span className="truncate text-[13px] text-fg-3">{op.email ?? "—"}</span>
                      {op.role !== "super_admin" && op.permissions && <span className="text-[12px] text-fg-3">{op.permissions.length} of {allKeys(catalog).length} permissions</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 lg:w-[300px]">
                    <Pill className={role.className} icon={role.icon}>{role.label}</Pill>
                    <Pill className={st.className} icon={st.icon}>{st.label}</Pill>
                  </div>

                  <div className="text-[13px] leading-5 text-fg-3 lg:w-[190px]">
                    {op.status === "invited" ? (
                      <>
                        Invited {fmtDay(op.invitedAt ?? op.createdAt)}{op.invitedBy ? ` by ${op.invitedBy}` : ""}
                        {op.inviteExpiresAt && <p className="text-fg-3">{new Date(op.inviteExpiresAt) < new Date() ? "Link expired" : `Link valid until ${fmtDay(op.inviteExpiresAt)}`}</p>}
                      </>
                    ) : op.lastActiveAt ? (
                      <span title={fmtDateTime(op.lastActiveAt)}>Last active {fmtDay(op.lastActiveAt)}</span>
                    ) : (
                      "Never signed in"
                    )}
                    {op.status === "suspended" && op.statusReason && <p className="line-clamp-2 text-warn" title={op.statusReason}>“{op.statusReason}”</p>}
                  </div>

                  {manage && !self && op.role !== "super_admin" ? (
                    <div className="flex flex-wrap items-center gap-1.5 lg:w-[176px] lg:justify-end">
                      {op.role !== "super_admin" && <RowAction icon="shield" label={`Edit ${op.fullName}'s role and permissions`} onClick={() => setDialog({ kind: "edit", op })} />}
                      {op.status === "invited" && (
                        <RowAction icon={busyId === op.id ? "loader" : "mail"} label={`Resend the invitation to ${op.fullName}`} onClick={() => resend(op)} disabled={busyId === op.id} spin={busyId === op.id} />
                      )}
                      {op.status === "active" && <RowAction icon="clock" label={`Suspend ${op.fullName}`} onClick={() => setDialog({ kind: "suspend", op })} />}
                      {op.status === "suspended" && <RowAction icon="flip" label={`Reactivate ${op.fullName}`} onClick={() => setDialog({ kind: "reactivate", op })} />}
                      <RowAction
                        icon="trash"
                        danger
                        label={op.status === "invited" ? `Revoke ${op.fullName}'s invitation` : `Remove ${op.fullName}`}
                        onClick={() => setDialog({ kind: op.status === "invited" ? "revoke" : "remove", op })}
                      />
                    </div>
                  ) : (
                    <div className="hidden lg:block lg:w-[176px]" />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {status === "ready" && catalog && <RolesPanel catalog={catalog} items={items} />}

      {dialog?.kind === "invite" && (
        <InviteDialog
          catalog={catalog}
          onCancel={() => setDialog(null)}
          onDone={(op) =>
            op.emailSent === false
              ? done(`${op.email} was invited, but the email couldn't be sent. Use "Resend invitation" to try again.`, "error")
              : done(`Invitation sent to ${op.email}.`)
          }
        />
      )}
      {dialog?.kind === "edit" && <EditDialog op={dialog.op} catalog={catalog} onCancel={() => setDialog(null)} onDone={() => done(`${dialog.op.fullName}'s access was updated. It applies on their next action.`)} />}
      {ACTIONS[dialog?.kind] && (
        <ConfirmActionDialog
          action={dialog.kind}
          op={dialog.op}
          onCancel={() => setDialog(null)}
          onDone={() => done(ACTIONS[dialog.kind].done(dialog.op.fullName))}
        />
      )}
    </>
  );
}

const roleRank = (o) => Object.keys(OPERATOR_ROLES).indexOf(o.role);

function Stat({ icon, tone, label, value }) {
  return (
    <div className="flex items-center gap-3.5 rounded-md border border-line bg-surface p-5">
      <span className={`flex size-11 items-center justify-center rounded ${tone}`}>
        <Icon name={icon} />
      </span>
      <div className="flex flex-col">
        <span className="text-[13px] font-semibold text-fg-2">{label}</span>
        {value == null ? <span className="mt-1 h-6 w-8 animate-pulse rounded bg-surface-2" /> : <span className="text-2xl font-extrabold leading-8 text-fg">{value}</span>}
      </div>
    </div>
  );
}

function Pill({ className, icon, children }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold leading-none ${className}`}>
      <Icon name={icon} size="sm" className="!size-3.5" />
      {children}
    </span>
  );
}

function RowAction({ icon, label, onClick, danger = false, disabled = false, spin = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-line text-fg-2 transition-colors disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
        danger ? "hover:border-live/40 hover:bg-danger-soft hover:text-live" : "hover:bg-surface-2 hover:text-fg"
      }`}
    >
      <Icon name={icon} size="sm" className={spin ? "animate-spin" : ""} />
    </button>
  );
}

const allKeys = (catalog) => catalog?.groups.flatMap((g) => g.permissions.map((p) => p.key)) ?? [];

/**
 * Roles & permissions: pick a role to see what it starts with (from the server's catalog) and, for each permission,
 * how many of the operators who hold that role really have it today.
 */
function RolesPanel({ catalog, items }) {
  const [roleKey, setRoleKey] = useState("admin");
  const role = catalog.roles.find((r) => r.key === roleKey) ?? catalog.roles[0];
  const members = items.filter((o) => o.role === role.key && o.status !== "invited");
  const known = members.filter((o) => o.permissions);
  const meta = OPERATOR_ROLES[role.key];
  return (
    <section className="overflow-hidden rounded-md border border-line bg-surface">
      <div className="flex flex-col gap-1 border-b border-line px-5 py-4">
        <h2 className="text-base font-extrabold text-fg">Roles & permissions</h2>
        <p className="text-[13px] text-fg-2">A role is a starting point. The super admin can grant or remove each permission per person when inviting or editing.</p>
      </div>
      <div role="tablist" aria-label="Roles" className="flex flex-wrap gap-2 border-b border-line px-5 py-3">
        {catalog.roles.map((r) => (
          <button
            key={r.key}
            type="button"
            role="tab"
            aria-selected={r.key === role.key}
            onClick={() => setRoleKey(r.key)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              r.key === role.key ? "border-primary bg-primary-soft text-primary-text" : "border-line text-fg-2 hover:bg-surface-2"
            }`}
          >
            <Icon name={OPERATOR_ROLES[r.key]?.icon ?? "shield"} size="sm" className="!size-4" />
            {r.label}
            <span className="rounded-full bg-surface-2 px-1.5 text-[11px] text-fg-2">{items.filter((o) => o.role === r.key).length}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" className="flex flex-col gap-4 px-5 py-4">
        <p className="flex items-start gap-2 text-sm text-fg-2">
          <Pill className={meta?.className ?? ""} icon={meta?.icon ?? "shield"}>{role.label}</Pill>
          <span>{role.description}</span>
        </p>
        {role.all && <p className="rounded bg-highlight/15 px-3 py-2 text-[13px] text-fg">The super admin always has every permission below, plus operator management. This can't be changed.</p>}
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-2">
          {catalog.groups.map((g) => (
            <div key={g.key} className="flex flex-col gap-1.5">
              <h3 className="flex items-center gap-1.5 text-[13px] font-extrabold text-fg">
                <Icon name={GROUP_ICONS[g.key] ?? "shield"} size="sm" className="!size-4 text-fg-3" /> {g.label}
              </h3>
              <ul className="flex flex-col gap-1">
                {g.permissions.map((p) => {
                  const byDefault = role.permissions.includes(p.key);
                  const holders = known.filter((o) => o.permissions.includes(p.key)).length;
                  return (
                    <li key={p.key} className="flex items-start gap-2 text-[13px] leading-5">
                      {byDefault ? <Icon name="check" size="sm" className="mt-0.5 !size-4 text-success" label="Included by default" /> : <span className="w-4 text-center text-fg-3" aria-label="Not included by default">—</span>}
                      <span className={byDefault ? "text-fg" : "text-fg-3"}>
                        {p.label}
                        {!role.all && known.length > 0 && <span className="ml-1.5 text-[11px] text-fg-3">{holders}/{known.length} have it</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        {members.length > 0 && (
          <p className="text-[13px] text-fg-2">
            {role.label}: {members.map((m) => m.fullName).join(", ")}
          </p>
        )}
      </div>
    </section>
  );
}

/** Checkboxes grouped by module. A permission's prerequisites are ticked with it, and can't be removed while it stays. */
function PermissionEditor({ catalog, value, onChange, disabled }) {
  const chosen = new Set(value);
  const requires = Object.fromEntries(catalog.groups.flatMap((g) => g.permissions.map((p) => [p.key, p.requires ?? []])));
  const lockedBy = (key) => value.find((k) => requires[k]?.includes(key));
  const toggle = (key) => {
    const next = new Set(chosen);
    if (next.has(key)) next.delete(key);
    else {
      next.add(key);
      requires[key].forEach((r) => next.add(r));
    }
    onChange(allKeys(catalog).filter((k) => next.has(k)));
  };
  return (
    <fieldset className="flex flex-col gap-4" disabled={disabled}>
      <legend className="mb-1 flex w-full items-center justify-between text-[13px] font-bold text-fg">
        <span>Permissions <span className="font-normal text-fg-3">({value.length} of {allKeys(catalog).length})</span></span>
        <span className="flex gap-3 text-xs font-semibold text-primary-text">
          <button type="button" className="cursor-pointer hover:underline" onClick={() => onChange(allKeys(catalog))}>All</button>
          <button type="button" className="cursor-pointer hover:underline" onClick={() => onChange([])}>None</button>
        </span>
      </legend>
      {catalog.groups.map((g) => (
        <div key={g.key} className="flex flex-col gap-1">
          <p className="text-xs font-extrabold uppercase tracking-wide text-fg-3">{g.label}</p>
          {g.permissions.map((p) => {
            const locked = chosen.has(p.key) && lockedBy(p.key);
            return (
              <label key={p.key} className="flex cursor-pointer items-start gap-2.5 rounded px-1 py-1 hover:bg-surface-2">
                <input type="checkbox" checked={chosen.has(p.key)} disabled={Boolean(locked)} onChange={() => toggle(p.key)} className="mt-1 size-4 accent-[var(--color-primary)]" />
                <span className="flex flex-col">
                  <span className="text-sm font-semibold text-fg">{p.label}</span>
                  {p.description && <span className="text-xs leading-4 text-fg-3">{p.description}</span>}
                  {locked && <span className="text-xs text-fg-3">Needed for “{catalog.groups.flatMap((x) => x.permissions).find((x) => x.key === locked)?.label}”.</span>}
                </span>
              </label>
            );
          })}
        </div>
      ))}
    </fieldset>
  );
}

/* ───────────── dialogs ───────────── */

function Modal({ title, description, onCancel, busy, onSubmit, children, footer, alert = false }) {
  const panelRef = useRef(null);
  const titleId = useId();
  const onKeyDown = useDialog(panelRef, () => !busy && onCancel());
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" onKeyDown={onKeyDown}>
      <div aria-hidden="true" onClick={() => !busy && onCancel()} className="animate-overlay-in fixed inset-0 bg-ink/50 dark:bg-black/60" />
      <form
        ref={panelRef}
        role={alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onSubmit={onSubmit}
        className="animate-dialog-in relative flex max-h-[calc(100vh-2rem)] w-full max-w-[520px] flex-col gap-5 overflow-y-auto rounded-md border border-line bg-surface p-6 shadow-pop outline-none"
      >
        <div className="flex flex-col gap-1.5">
          <h2 id={titleId} className="break-words text-xl font-extrabold leading-7 text-fg">{title}</h2>
          {description && <p className="text-sm leading-5 text-fg-2">{description}</p>}
        </div>
        {children}
        <div className="flex justify-end gap-2.5">{footer}</div>
      </form>
    </div>,
    document.body
  );
}

function RolePicker({ value, onChange, catalog }) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-bold text-fg">Role</legend>
      {catalog.roles.filter((r) => r.assignable).map((r) => {
        const meta = OPERATOR_ROLES[r.key];
        return (
          <label
            key={r.key}
            className={`flex cursor-pointer items-start gap-3 rounded border p-3 transition-colors ${value === r.key ? "border-primary bg-primary-soft/60" : "border-line hover:bg-surface-2"}`}
          >
            <input type="radio" name={name} value={r.key} checked={value === r.key} onChange={() => onChange(r.key)} className="mt-1 size-4 accent-[var(--color-primary)]" />
            <span className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-sm font-bold text-fg">
                <Icon name={meta?.icon ?? "shield"} size="sm" className="!size-4 text-fg-2" /> {r.label}
              </span>
              <span className="text-[13px] leading-5 text-fg-2">{r.description}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** Role + permissions state shared by the invite and edit forms: changing the role loads that role's defaults. */
function useAccess(catalog, initialRole, initialPermissions) {
  const presetOf = useCallback((role) => catalog.roles.find((r) => r.key === role)?.permissions ?? [], [catalog]);
  const [role, setRoleState] = useState(initialRole);
  const [permissions, setPermissions] = useState(initialPermissions ?? presetOf(initialRole));
  const setRole = (next) => {
    setRoleState(next);
    setPermissions(presetOf(next));
  };
  return { role, setRole, permissions, setPermissions };
}

function InviteDialog({ catalog, onCancel, onDone }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const access = useAccess(catalog, "moderator");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onDone(await inviteOperator({ fullName, email, role: access.role, permissions: access.permissions }));
    } catch (err) {
      setError(errorText(err, "The invitation couldn't be sent."));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Invite an operator"
      description="They get an email with a link to set their password and open the admin area with the permissions you choose."
      onCancel={onCancel}
      busy={busy}
      onSubmit={submit}
      footer={
        <>
          <Button variant="outline" size="s" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="submit" size="s" disabled={busy || !fullName.trim() || !email.trim()} aria-busy={busy}>
            {busy ? <Icon name="loader" size="sm" className="animate-spin" /> : <Icon name="mail" size="sm" />}
            Send invitation
          </Button>
        </>
      }
    >
      <Input label="Full name" icon="user" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={80} required autoComplete="off" />
      <Input label="Email" icon="mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@univ-boumerdes.dz" required autoComplete="off" />
      <RolePicker catalog={catalog} value={access.role} onChange={access.setRole} />
      <PermissionEditor catalog={catalog} value={access.permissions} onChange={access.setPermissions} disabled={busy} />
      {error && <ErrorLine>{error}</ErrorLine>}
    </Modal>
  );
}

function EditDialog({ op, catalog, onCancel, onDone }) {
  const [fullName, setFullName] = useState(op.fullName);
  const access = useAccess(catalog, op.role, op.permissions ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unchanged = useMemo(
    () => fullName.trim() === op.fullName && access.role === op.role && access.permissions.join() === (op.permissions ?? []).join(),
    [fullName, access.role, access.permissions, op]
  );

  const submit = async (e) => {
    e.preventDefault();
    if (unchanged) return onCancel();
    setBusy(true);
    setError("");
    try {
      await updateOperator(op.id, { fullName, role: access.role, permissions: access.permissions });
      onDone();
    } catch (err) {
      setError(errorText(err, "The changes couldn't be saved."));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Edit ${op.fullName}`}
      description="Changes apply on their very next action. Each change is recorded in the change log."
      onCancel={onCancel}
      busy={busy}
      onSubmit={submit}
      footer={
        <>
          <Button variant="outline" size="s" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="submit" size="s" disabled={busy || unchanged} aria-busy={busy}>
            {busy && <Icon name="loader" size="sm" className="animate-spin" />}
            Save changes
          </Button>
        </>
      }
    >
      <Input label="Full name" icon="user" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={80} required autoComplete="off" />
      <RolePicker catalog={catalog} value={access.role} onChange={access.setRole} />
      <PermissionEditor catalog={catalog} value={access.permissions} onChange={access.setPermissions} disabled={busy} />
      {error && <ErrorLine>{error}</ErrorLine>}
    </Modal>
  );
}

function ConfirmActionDialog({ action, op, onCancel, onDone }) {
  const def = ACTIONS[action];
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const required = def.reason === "required";
  const ok = !required || reason.trim().length >= REASON_MIN;

  const submit = async (e) => {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await operatorAction(op.id, action === "revoke" ? "remove" : action, reason);
      onDone();
    } catch (err) {
      setError(errorText(err, "That didn't work. Please try again."));
      setBusy(false);
    }
  };

  return (
    <Modal
      alert
      title={def.title(op.fullName)}
      description={def.message}
      onCancel={onCancel}
      busy={busy}
      onSubmit={submit}
      footer={
        <>
          <Button variant="outline" size="s" onClick={onCancel} disabled={busy}>Keep as is</Button>
          <Button type="submit" variant={def.tone} size="s" disabled={busy || !ok} aria-busy={busy}>
            {busy && <Icon name="loader" size="sm" className="animate-spin" />}
            {def.confirm}
          </Button>
        </>
      }
    >
      {def.reason !== "none" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={reasonId} className="text-[13px] font-bold text-fg">
            Reason {required ? <span aria-hidden="true">*</span> : <span className="font-normal text-fg-3">(optional)</span>}
          </label>
          <textarea
            id={reasonId}
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required={required}
            placeholder="Recorded in the change log."
            className={textareaCls}
          />
          {required && !ok && <p className="text-xs text-fg-3">At least {REASON_MIN} characters.</p>}
        </div>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
    </Modal>
  );
}
