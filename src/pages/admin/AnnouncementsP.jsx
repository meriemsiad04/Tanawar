<<<<<<< HEAD
import { useCallback, useEffect, useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import Dropdown from "../../Components/uiC/Dropdown.jsx";
import AdminDialog from "../../Components/sharedC/AdminDialog.jsx";
import ConfirmDialog from "../../Components/sharedC/ConfirmDialog.jsx";
import {
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_PRIORITIES,
  ANNOUNCEMENT_STATES,
  FEEDBACK_STATUSES,
  FEEDBACK_TYPES,
  createAnnouncement,
  deleteAnnouncement,
  getFeedback,
  labelOf,
  listAnnouncements,
  listFeedback,
  publishAnnouncement,
  replyToFeedback,
  setFeedbackStatus,
  unpublishAnnouncement,
  updateAnnouncement,
} from "../../services/communicationService.js";
import { PERIODS } from "../../services/adminSystemService.js";
import { adminErrorText } from "./students/format.js";
import { Badge, CountChips, EmptyState, ErrorState, Filter, ListSkeleton, Notice, Pager, Tabs } from "./adminUi.jsx";
import { can, fmtWhen, useAdminList, useDebounced, useHashTab } from "./adminHooks.js";

const PRIORITY_TONES = { normal: "bg-surface-2 text-fg-2", important: "bg-warn-soft text-warn", urgent: "bg-danger-soft text-live" };
const textareaClass =
  "resize-y rounded-[10px] border border-line-strong bg-surface p-3 text-sm leading-5 text-fg outline-none focus-visible:ring-4 focus-visible:ring-primary/30";

/**
 * Admin: Announcements & Feedback (/admin/announcements, #feedback for the second tab).
 * Announcements: drafts, publishing to every student or a faculty / levels, expiry, unpublishing (students read them on
 * their dashboard). Feedback: what students send from Help, with replies and a status. Contract:
 * services/communicationService.js. Every rule is enforced by the server; hiding a button is UX only.
 */
export default function AnnouncementsP() {
  const [tab, setTab] = useHashTab(["announcements", "feedback"], "announcements");
  const [newFeedback, setNewFeedback] = useState(null);
  const onCounts = useCallback((c) => setNewFeedback(c?.new || null), []);
  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Announcements & Feedback</h1>
        <p className="text-sm leading-5 text-fg-2">Messages to students, and what they tell the team back.</p>
      </header>
      <Tabs
        label="Announcements and feedback"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "announcements", label: "Announcements", icon: "megaphone" },
          { key: "feedback", label: "Feedback", icon: "inbox", badge: newFeedback },
        ]}
      />
      {tab === "announcements" ? <AnnouncementsTab /> : <FeedbackTab onCounts={onCounts} />}
    </>
  );
}

/* ───────────────────────────── announcements ───────────────────────────── */

function AnnouncementsTab() {
  const manage = can("announcements.manage");
  const [query, setQuery] = useState("");
  const q = useDebounced(query);
  const [state, setState] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const list = useAdminList(listAnnouncements, { q, state, category, page });
  const [editing, setEditing] = useState(null); // null | "new" | announcement
  const [confirm, setConfirm] = useState(null); // announcement to delete
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);

  const data = list.data;
  const items = data?.items ?? [];
  const counts = data?.counts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + b, 0);

  const act = async (a, fn, done) => {
    setBusyId(a.id);
    try {
      await fn(a.id);
      setNotice({ text: done });
      list.reload();
    } catch (err) {
      setNotice({ text: adminErrorText(err, "That didn't work. Please try again."), tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Notice notice={notice} onClose={() => setNotice(null)} />
      <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <div className="flex-1">
            <Input
              label="Search"
              icon="search"
              type="search"
              placeholder="Title or message…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="md:w-56">
            <Filter
              label="Category"
              value={category}
              onChange={(v) => {
                setCategory(v);
                setPage(1);
              }}
              options={ANNOUNCEMENT_CATEGORIES}
              all="All categories"
            />
          </div>
          {manage && (
            <Button size="m" onClick={() => setEditing("new")}>
              <Icon name="plus" size="sm" /> New announcement
            </Button>
          )}
        </div>
        <CountChips
          label="State"
          value={state}
          onChange={(v) => {
            setState(v);
            setPage(1);
          }}
          options={[
            { value: "", label: "All", count: all },
            ...Object.entries(ANNOUNCEMENT_STATES).map(([value, s]) => ({ value, label: s.label, count: counts[value] ?? 0 })),
          ]}
        />
      </div>

      <section aria-busy={list.loading} className="overflow-hidden rounded-md border border-line bg-surface">
        {!data && list.loading ? (
          <ListSkeleton label="Loading announcements" />
        ) : list.error && !data ? (
          <ErrorState error={list.error} fallback="We couldn't load the announcements." onRetry={list.reload} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="megaphone"
            title={q || state || category ? "No announcement matches these filters." : "No announcements yet."}
            hint={manage ? "Write one with “New announcement”: save it as a draft or publish it right away." : null}
          />
        ) : (
          <div className={`transition-opacity ${list.loading ? "opacity-60" : ""}`}>
            <ul className="divide-y divide-line">
              {items.map((a) => (
                <li key={a.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-start">
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={ANNOUNCEMENT_STATES[a.state]?.tone}>{ANNOUNCEMENT_STATES[a.state]?.label ?? a.state}</Badge>
                      {a.priority !== "normal" && <Badge tone={PRIORITY_TONES[a.priority]}>{labelOf(ANNOUNCEMENT_PRIORITIES, a.priority)}</Badge>}
                      <span className="text-xs font-semibold text-fg-3">{labelOf(ANNOUNCEMENT_CATEGORIES, a.category)}</span>
                    </div>
                    <p className="text-[15px] font-bold leading-5 text-fg">{a.title}</p>
                    <p className="line-clamp-2 whitespace-pre-line text-[13px] leading-5 text-fg-2">{a.body}</p>
                    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-3">
                      <span>
                        {audienceText(a.audience)} · {a.reach ?? 0} student{a.reach === 1 ? "" : "s"}
                      </span>
                      <span>{a.publishedAt ? `Published ${fmtWhen(a.publishedAt)}` : `Created ${fmtWhen(a.createdAt)}`}</span>
                      {a.expiresAt && <span>Expires {fmtWhen(a.expiresAt)}</span>}
                      {a.createdBy && <span>by {a.createdBy}</span>}
                    </p>
                  </div>
                  {manage && (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button size="s" variant="outline" disabled={busyId === a.id} onClick={() => setEditing(a)}>
                        <Icon name="pencil" size="sm" /> Edit
                      </Button>
                      {a.state === "live" ? (
                        <Button size="s" variant="outline" disabled={busyId === a.id} onClick={() => act(a, unpublishAnnouncement, "Unpublished: students no longer see it.")}>
                          <Icon name="eyeOff" size="sm" /> Unpublish
                        </Button>
                      ) : a.state !== "expired" ? (
                        <Button size="s" disabled={busyId === a.id} onClick={() => act(a, publishAnnouncement, "Published: students see it now.")}>
                          <Icon name="send" size="sm" /> Publish
                        </Button>
                      ) : null}
                      <Button size="s" variant="outline" disabled={busyId === a.id} onClick={() => setConfirm(a)} aria-label={`Delete ${a.title}`}>
                        <Icon name="trash" size="sm" />
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} count={items.length} loading={list.loading} onPage={setPage} noun="announcement" />
          </div>
        )}
      </section>

      {editing && (
        <AnnouncementEditor
          announcement={editing === "new" ? null : editing}
          faculties={data?.facets?.faculties ?? []}
          levels={data?.facets?.levels ?? []}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            setNotice({ text });
            list.reload();
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title="Delete this announcement?"
          message={`“${confirm.title}” is removed for good, also for the students who can see it now.`}
          confirmLabel="Delete"
          busy={busyId === confirm.id}
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            await act(confirm, deleteAnnouncement, "Announcement deleted.");
            setConfirm(null);
          }}
        />
      )}
    </div>
  );
}

function audienceText(audience) {
  const faculty = audience?.faculty ?? "All faculties";
  const levels = audience?.levels?.length ? audience.levels.join(", ") : "all levels";
  return `${faculty} · ${levels}`;
}

/** `datetime-local` value (local time) from an ISO string. */
const toLocalInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function AnnouncementEditor({ announcement, faculties, levels, onClose, onSaved }) {
  const editing = Boolean(announcement);
  const [values, setValues] = useState(() => ({
    title: announcement?.title ?? "",
    body: announcement?.body ?? "",
    category: announcement?.category ?? "general",
    priority: announcement?.priority ?? "normal",
    facultyId: announcement?.audience?.facultyId != null ? String(announcement.audience.facultyId) : "",
    levels: announcement?.audience?.levels ?? [],
    expiresAt: toLocalInput(announcement?.expiresAt),
  }));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  const set = (field, value) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };
  const toggleLevel = (l) => set("levels", values.levels.includes(l) ? values.levels.filter((x) => x !== l) : [...values.levels, l]);

  const save = async (publish) => {
    const next = {};
    if (values.title.trim().length < 3) next.title = "Use 3 to 120 characters.";
    if (!values.body.trim()) next.body = "Write the message.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const body = {
      title: values.title.trim(),
      body: values.body.trim(),
      category: values.category,
      priority: values.priority,
      audience: { facultyId: values.facultyId ? Number(values.facultyId) : null, levels: values.levels },
      expiresAt: values.expiresAt ? new Date(values.expiresAt).toISOString() : null,
    };
    setBusy(true);
    setFormError("");
    try {
      if (editing) {
        await updateAnnouncement(announcement.id, body);
        if (publish) await publishAnnouncement(announcement.id);
        onSaved(publish ? "Saved and published." : "Changes saved.");
      } else {
        await createAnnouncement({ ...body, publish });
        onSaved(publish ? "Published: students see it now." : "Saved as a draft.");
      }
    } catch (err) {
      const fields = err?.details?.fields;
      if (fields) setErrors(fields);
      setFormError(fields ? Object.values(fields).join(" ") : adminErrorText(err, "We couldn't save the announcement."));
      setBusy(false);
    }
  };

  const canPublish = !editing || ["draft", "unpublished"].includes(announcement.state);
  return (
    <AdminDialog
      title={editing ? "Edit announcement" : "New announcement"}
      subtitle={
        editing
          ? `Currently ${(ANNOUNCEMENT_STATES[announcement.state]?.label ?? announcement.state).toLowerCase()}.`
          : "Students see it on their dashboard once it's published."
      }
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button size="s" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button size="s" variant="outline" onClick={() => save(false)} disabled={busy}>
            {editing ? "Save changes" : "Save draft"}
          </Button>
          {canPublish && (
            <Button size="s" onClick={() => save(true)} disabled={busy}>
              <Icon name="send" size="sm" /> {busy ? "Saving…" : editing ? "Save & publish" : "Publish now"}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-[10px] bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-live">
            {formError}
          </p>
        )}
        <Input label="Title *" maxLength={120} value={values.title} onChange={(e) => set("title", e.target.value)} error={errors.title} disabled={busy} />
        <label className="flex flex-col gap-1.5">
          <span className="flex justify-between text-[13px] font-bold leading-[18px] text-fg">
            Message *<span className="font-normal text-fg-3">{values.body.length}/2000</span>
          </span>
          <textarea rows={6} maxLength={2000} value={values.body} onChange={(e) => set("body", e.target.value)} disabled={busy} className={textareaClass} />
          {errors.body && <span className="text-xs font-semibold text-live">{errors.body}</span>}
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold text-fg">Category</span>
            <Dropdown ariaLabel="Category" value={values.category} onChange={(v) => set("category", v)} options={ANNOUNCEMENT_CATEGORIES} disabled={busy} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold text-fg">Priority</span>
            <Dropdown ariaLabel="Priority" value={values.priority} onChange={(v) => set("priority", v)} options={ANNOUNCEMENT_PRIORITIES} disabled={busy} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold text-fg">Faculty</span>
            <Dropdown
              ariaLabel="Faculty"
              value={values.facultyId}
              onChange={(v) => set("facultyId", v)}
              options={faculties.map((f) => ({ value: String(f.id), label: f.name }))}
              placeholder="All faculties"
              emptyOption
              disabled={busy}
            />
          </div>
          <Input
            label="Expires (optional)"
            type="datetime-local"
            value={values.expiresAt}
            onChange={(e) => set("expiresAt", e.target.value)}
            error={errors.expiresAt}
            disabled={busy}
          />
        </div>
        <fieldset className="flex flex-col gap-2" disabled={busy}>
          <legend className="mb-1 text-[13px] font-bold text-fg">
            Levels <span className="font-normal text-fg-3">(none selected = every level)</span>
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {levels.map((l) => {
              const on = values.levels.includes(l);
              return (
                <button
                  key={l}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleLevel(l)}
                  className={`h-8 cursor-pointer rounded-full border px-3 text-xs font-bold focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 ${
                    on ? "border-primary bg-primary-soft text-primary-text" : "border-line-strong text-fg-2 hover:text-fg"
                  }`}
                >
                  {l}
                </button>
              );
            })}
          </div>
          {errors.audience && <span className="text-xs font-semibold text-live">{errors.audience}</span>}
        </fieldset>
      </div>
    </AdminDialog>
  );
}

/* ───────────────────────────── feedback ───────────────────────────── */

function FeedbackTab({ onCounts }) {
  const [query, setQuery] = useState("");
  const q = useDebounced(query);
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [period, setPeriod] = useState("");
  const [page, setPage] = useState(1);
  const list = useAdminList(listFeedback, { q, status, type, period, page });
  const [open, setOpen] = useState(null);

  const data = list.data;
  const items = data?.items ?? [];
  const counts = data?.counts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  useEffect(() => {
    if (data) onCounts?.(data.counts);
  }, [data, onCounts]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1.6fr)_repeat(2,minmax(0,1fr))] md:items-end">
          <Input
            label="Search"
            icon="search"
            type="search"
            placeholder="Subject, message, student, matricule…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
          <Filter
            label="Type"
            value={type}
            onChange={(v) => {
              setType(v);
              setPage(1);
            }}
            options={FEEDBACK_TYPES}
            all="All types"
          />
          <Filter
            label="Period"
            value={period}
            onChange={(v) => {
              setPeriod(v);
              setPage(1);
            }}
            options={PERIODS}
            all="Any time"
          />
        </div>
        <CountChips
          label="Status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: "", label: "All", count: all },
            ...Object.entries(FEEDBACK_STATUSES).map(([value, s]) => ({ value, label: s.label, count: counts[value] ?? 0 })),
          ]}
        />
      </div>

      <section aria-busy={list.loading} className="overflow-hidden rounded-md border border-line bg-surface">
        {!data && list.loading ? (
          <ListSkeleton label="Loading feedback" />
        ) : list.error && !data ? (
          <ErrorState error={list.error} fallback="We couldn't load the feedback." onRetry={list.reload} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="inbox"
            title={q || status || type || period ? "Nothing matches these filters." : "No feedback yet."}
            hint="Students send feedback, suggestions and bug reports from the Help page."
          />
        ) : (
          <div className={`transition-opacity ${list.loading ? "opacity-60" : ""}`}>
            <ul className="divide-y divide-line">
              {items.map((f) => {
                const t = FEEDBACK_TYPES.find((x) => x.value === f.type);
                return (
                  <li key={f.id}>
                    <button
                      type="button"
                      onClick={() => setOpen(f.id)}
                      className="flex w-full cursor-pointer items-start gap-3.5 px-5 py-4 text-left hover:bg-surface-2/60 focus-visible:bg-surface-2 focus-visible:outline-none"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-fg-2">
                        <Icon name={t?.icon ?? "message"} size="sm" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="min-w-0 truncate text-[15px] font-bold text-fg">{f.subject}</span>
                          <Badge tone={FEEDBACK_STATUSES[f.status]?.tone}>{FEEDBACK_STATUSES[f.status]?.label ?? f.status}</Badge>
                        </span>
                        <span className="line-clamp-1 text-[13px] text-fg-2">{f.message}</span>
                        <span className="text-xs text-fg-3">
                          {t?.label ?? f.type} · {f.author.name} ({f.author.matricule}
                          {f.author.level ? ` · ${f.author.level}` : ""}) · {fmtWhen(f.createdAt)}
                          {f.responseCount ? ` · ${f.responseCount} repl${f.responseCount === 1 ? "y" : "ies"}` : ""}
                        </span>
                      </span>
                      <Icon name="chevronRight" size="sm" className="mt-2 shrink-0 text-fg-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} count={items.length} loading={list.loading} onPage={setPage} noun="message" />
          </div>
        )}
      </section>

      {open && <FeedbackDialog id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
}

function FeedbackDialog({ id, onClose, onChanged }) {
  const respond = can("feedback.respond");
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  const load = useCallback(() => getFeedback(id).then(setDetail, setError), [id]);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn) => {
    setBusy(true);
    setActionError("");
    try {
      setDetail(await fn());
      onChanged();
      return true;
    } catch (err) {
      setActionError(adminErrorText(err, "That didn't work. Please try again."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async (status) => {
    if (!reply.trim()) {
      setActionError("Write a reply first.");
      return;
    }
    if (await run(() => replyToFeedback(id, reply.trim(), status))) setReply("");
  };

  return (
    <AdminDialog
      title={detail?.subject ?? "Feedback"}
      subtitle={detail ? `${labelOf(FEEDBACK_TYPES, detail.type)} from ${detail.author.name} · ${fmtWhen(detail.createdAt)}` : null}
      onClose={onClose}
      busy={busy}
      width="max-w-[680px]"
      footer={
        respond && detail ? (
          <>
            <Button size="s" variant="outline" disabled={busy} onClick={() => send("resolved")}>
              Reply & resolve
            </Button>
            <Button size="s" disabled={busy} onClick={() => send()}>
              <Icon name="send" size="sm" /> {busy ? "Sending…" : "Send reply"}
            </Button>
          </>
        ) : null
      }
    >
      {!detail ? (
        error ? (
          <ErrorState error={error} fallback="We couldn't open this feedback." onRetry={load} />
        ) : (
          <ListSkeleton label="Loading" rows={2} />
        )
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-3">
            <Badge tone={FEEDBACK_STATUSES[detail.status]?.tone}>{FEEDBACK_STATUSES[detail.status]?.label}</Badge>
            <span>
              {detail.author.matricule}
              {detail.author.level ? ` · ${detail.author.level}` : ""}
              {detail.author.faculty ? ` · ${detail.author.faculty}` : ""}
            </span>
            {detail.author.id && (
              <a href={`/admin/users?student=${encodeURIComponent(detail.author.id)}`} className="font-bold text-primary-text hover:underline">
                Open student
              </a>
            )}
          </div>
          <p className="whitespace-pre-line rounded-[14px] bg-surface-2 px-4 py-3 text-sm leading-6 text-fg">{detail.message}</p>

          {detail.responses.length > 0 && (
            <ol className="flex flex-col gap-2.5">
              {detail.responses.map((r) => (
                <li key={r.id} className="rounded-[14px] border border-line px-4 py-3">
                  <p className="text-xs font-bold text-primary-text">
                    {r.authorName} · {fmtWhen(r.createdAt)}
                  </p>
                  <p className="whitespace-pre-line pt-1 text-sm leading-6 text-fg">{r.message}</p>
                </li>
              ))}
            </ol>
          )}

          {actionError && (
            <p role="alert" className="rounded-[10px] bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-live">
              {actionError}
            </p>
          )}

          {respond && (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-[13px] font-bold text-fg">Reply to the student</span>
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  disabled={busy}
                  placeholder="The student reads this on their Help page, signed “TANAWAR team”."
                  className={textareaClass}
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-bold text-fg">Status:</span>
                {Object.entries(FEEDBACK_STATUSES).map(([value, s]) => (
                  <button
                    key={value}
                    type="button"
                    disabled={busy || detail.status === value}
                    onClick={() => run(() => setFeedbackStatus(id, value))}
                    className={`h-8 cursor-pointer rounded-full border px-3 text-xs font-bold disabled:cursor-default ${
                      detail.status === value ? "border-primary bg-primary-soft text-primary-text" : "border-line-strong text-fg-2 hover:text-fg"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </AdminDialog>
=======
import { useEffect, useState } from "react";
import Icon from "../../Components/uiC/Icon.jsx";
import { hasPermission } from "../../services/adminSystemService.js";
import { getSession } from "../../services/authService.js";
import AnnouncementsPanel from "./announcements/AnnouncementsPanel.jsx";
import FeedbackPanel from "./announcements/FeedbackPanel.jsx";

const TABS = [
  { key: "announcements", label: "Announcements", icon: "megaphone", view: "announcements.view", change: "announcements.manage" },
  { key: "feedback", label: "Feedback", icon: "message", view: "feedback.view", change: "feedback.respond" },
];

/**
 * Admin: Announcements & Feedback (/admin/announcements, tabs #announcements / #feedback).
 * Announcements reach students on their dashboard; feedback is what students send back from the Help page.
 * Spec + backend contract: docs/announcements-feedback.md. A tab is offered only to operators who can read it, and the
 * buttons only to those who can change things; the server enforces both.
 */
export default function AnnouncementsP() {
  const user = getSession()?.user;
  const tabs = TABS.filter((t) => hasPermission(user, t.view));
  const readTab = () => {
    const h = window.location.hash.slice(1);
    return tabs.find((t) => t.key === h)?.key ?? tabs[0]?.key;
  };
  const [tab, setTab] = useState(readTab);
  const [notice, setNotice] = useState({ text: "", tone: "ok" });
  const [open, setOpen] = useState(null); // feedback still to answer, for the tab badge

  useEffect(() => {
    const onHash = () => setTab(readTab());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }); // re-bound each render so readTab sees the current tabs

  const selectTab = (key) => {
    setTab(key);
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${key}`);
  };
  const say = (text, tone = "ok") => setNotice({ text, tone });
  const current = tabs.find((t) => t.key === tab);

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Announcements &amp; Feedback</h1>
        <p className="max-w-[720px] text-sm leading-5 text-fg-2">
          Publish messages that appear on the student dashboard, and read, answer and track what students send back.
        </p>
      </header>

      {notice.text && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`animate-dialog-in flex items-start gap-2 rounded border px-4 py-3 text-sm font-semibold ${
            notice.tone === "error" ? "border-live/25 bg-danger-soft text-live" : "border-primary/25 bg-primary-soft text-primary-text"
          }`}
        >
          <Icon name={notice.tone === "error" ? "alert" : "check"} size="sm" className="mt-px" />
          <span className="flex-1">{notice.text}</span>
          <button type="button" onClick={() => say("")} aria-label="Dismiss" className="cursor-pointer rounded opacity-70 hover:opacity-100">
            <Icon name="close" size="sm" />
          </button>
        </div>
      )}

      <div className="flex flex-col gap-4">
        {tabs.length > 1 && (
          <div role="tablist" aria-label="Announcements and feedback" className="inline-flex w-fit max-w-full gap-1 overflow-x-auto rounded-md bg-surface-2 p-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`ann-tab-${t.key}`}
                aria-selected={tab === t.key}
                aria-controls={`ann-panel-${t.key}`}
                onClick={() => selectTab(t.key)}
                className={`flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded px-4 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 ${
                  tab === t.key ? "bg-surface text-fg shadow-sm" : "text-fg-2 hover:text-fg"
                }`}
              >
                <Icon name={t.icon} size="sm" />
                {t.label}
                {t.key === "feedback" && open ? <span className="rounded-full bg-warn px-1.5 py-0.5 text-[11px] leading-none text-white dark:text-ink">{open}</span> : null}
              </button>
            ))}
          </div>
        )}

        {current && (
          <div role="tabpanel" id={`ann-panel-${current.key}`} aria-labelledby={`ann-tab-${current.key}`}>
            {current.key === "announcements" ? (
              <AnnouncementsPanel canManage={hasPermission(user, current.change)} onNotice={say} />
            ) : (
              <FeedbackPanel canRespond={hasPermission(user, current.change)} onNotice={say} onCount={setOpen} />
            )}
          </div>
        )}
      </div>
    </>
>>>>>>> d4dd051 (language switcher fixes)
  );
}
