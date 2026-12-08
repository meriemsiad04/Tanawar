import { useCallback, useEffect, useMemo, useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import Select from "../../Components/uiC/Select.jsx";
import ConfirmDialog from "../../Components/sharedC/ConfirmDialog.jsx";
import EntityDialog from "./academics/EntityDialog.jsx";
import { ACADEMICS_CHANGED, KIND_LABEL, deleteEntity, loadAcademics, saveEntity, setCurriculum } from "../../services/academicsService.js";
import { adminErrorText } from "./students/format.js";

const TABS = [
  { value: "faculties", label: "Faculties", icon: "cap" },
  { value: "departments", label: "Majors", icon: "layers" },
  { value: "modules", label: "Modules", icon: "books" },
  { value: "curriculum", label: "Curriculum", icon: "clipboard" },
  { value: "locations", label: "Rooms", icon: "pin" },
];
const readTab = () => (TABS.some((t) => t.value === window.location.hash.slice(1)) ? window.location.hash.slice(1) : "faculties");

const Badge = ({ children, tone = "neutral" }) => (
  <span className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-bold ${tone === "off" ? "bg-warn-soft text-warn" : "bg-surface-2 text-fg-2"}`}>{children}</span>
);

/** The rows of each tab: [primary text, secondary text, extra badges]. */
function describe(kind, row) {
  if (kind === "faculties") return [row.name, `${row.code} · ${row.majors} majors · ${row.students} students`];
  if (kind === "departments") return [row.name, `${row.faculty} · ${row.moduleCount} curriculum modules · ${row.students} students`];
  if (kind === "modules") return [row.name, `${row.code} · ${row.levels.join(", ")} · ${row.sessions} sessions`];
  return [row.name, `${row.faculty ?? "Shared"} · ${row.sessions} sessions`];
}

function Curriculum({ data, onChanged, flash }) {
  const majors = data.departments;
  const [majorId, setMajorId] = useState(majors[0] ? String(majors[0].id) : "");
  const [level, setLevel] = useState(data.levels[0]);
  const stored = useMemo(
    () => data.curriculum.filter((c) => String(c.departmentId) === majorId && c.level === level).map((c) => c.moduleId),
    [data, majorId, level],
  );
  const [draft, setDraft] = useState({}); // unsaved choices, per "major|level"
  const draftKey = `${majorId}|${level}`;
  const picked = draft[draftKey] ?? stored;
  const setPicked = (next) => setDraft((d) => ({ ...d, [draftKey]: next }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const available = data.modules.filter((m) => m.levels.includes(level) && (m.isActive || stored.includes(m.id)));
  const dirty = picked.length !== stored.length || picked.some((id) => !stored.includes(id));
  const toggle = (id) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await setCurriculum(Number(majorId), level, picked);
      setDraft((d) => ({ ...d, [draftKey]: undefined }));
      flash("Curriculum saved.");
      await onChanged();
    } catch (err) {
      setError(adminErrorText(err, "The curriculum couldn't be saved."));
    }
    setBusy(false);
  };

  if (!majors.length) return <p className="py-10 text-center text-sm text-fg-2">Add a major first.</p>;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm leading-5 text-fg-2">Choose which modules each major teaches at each level. Students of a major see these modules first.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Major" icon="layers" value={majorId} onChange={(e) => setMajorId(e.target.value)} options={majors.map((m) => ({ value: String(m.id), label: `${m.name} (${m.faculty})` }))} />
        <Select label="Level" icon="levels" value={level} onChange={(e) => setLevel(e.target.value)} options={data.levels} />
      </div>
      {available.length === 0 ? (
        <p className="rounded-md border border-dashed border-line py-8 text-center text-sm text-fg-2">No module is taught at {level} yet. Add one in the Modules tab.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {available.map((m) => (
            <li key={m.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-md border border-line px-3 py-2.5 text-sm hover:bg-surface-2">
                <input type="checkbox" className="size-4 accent-primary" checked={picked.includes(m.id)} onChange={() => toggle(m.id)} disabled={busy} />
                <span className="flex-1 font-semibold text-fg">{m.name}</span>
                {!m.isActive && <Badge tone="off">Inactive</Badge>}
              </label>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-[13px] font-semibold text-live">{error}</p>}
      <div className="flex items-center justify-end gap-3">
        <span className="text-xs text-fg-3">{picked.length} selected</span>
        <Button size="s" onClick={save} disabled={!dirty || busy} aria-busy={busy}>
          {busy && <Icon name="loader" size="sm" className="animate-spin" />} Save curriculum
        </Button>
      </div>
    </div>
  );
}

/**
 * Admin: Academic Management (/admin/academics… via /admin/modules): faculties, majors, modules with their levels, the curriculum
 * and rooms. Students' forms read the same data (GET /catalog). Contract: docs/academic-management.md. Content only, rendered inside AdminLayout.
 */
export default function ModulesP() {
  const [{ status, data, error }, setLoaded] = useState({ status: "loading", data: null, error: null });
  // Refreshes in place: the page keeps showing the last data (and the Curriculum selection) while it reloads.
  const reload = useCallback(
    () => loadAcademics().then(
      (next) => setLoaded({ status: "ready", data: next, error: null }),
      (err) => setLoaded((s) => (s.data ? s : { status: "error", data: null, error: err })),
    ),
    [],
  );
  useEffect(() => {
    reload();
  }, [reload]);
  const [tab, setTab] = useState(readTab);
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState(null); // { kind, row }
  const [deleting, setDeleting] = useState(null); // { kind, row }
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState({ text: "", tone: "ok" });

  useEffect(() => {
    const onHash = () => setTab(readTab());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (!notice.text) return;
    const t = setTimeout(() => setNotice({ text: "", tone: "ok" }), 6000);
    return () => clearTimeout(t);
  }, [notice]);
  // Reload after changes made elsewhere (dev stand-in or another tab of this page).
  useEffect(() => {
    window.addEventListener(ACADEMICS_CHANGED, reload);
    return () => window.removeEventListener(ACADEMICS_CHANGED, reload);
  }, [reload]);

  const flash = (text, tone = "ok") => setNotice({ text, tone });
  const choose = (value) => {
    window.location.hash = value;
    setTab(value);
    setSearch("");
  };

  const rows = useMemo(() => {
    if (!data || tab === "curriculum") return [];
    const q = search.trim().toLowerCase();
    return data[tab].filter((r) => !q || describe(tab, r).join(" ").toLowerCase().includes(q));
  }, [data, tab, search]);

  const toggleActive = async (kind, row) => {
    try {
      await saveEntity(kind, row.id, { isActive: !row.isActive });
      flash(`${row.name} is now ${row.isActive ? "inactive" : "active"}.`);
      reload();
    } catch (err) {
      flash(adminErrorText(err, "Couldn't change it."), "error");
    }
  };

  const confirmDelete = async () => {
    setBusy(true);
    try {
      await deleteEntity(deleting.kind, deleting.row.id);
      flash(`${deleting.row.name} was deleted.`);
      reload();
    } catch (err) {
      flash(adminErrorText(err, "It couldn't be deleted."), "error");
    }
    setBusy(false);
    setDeleting(null);
  };

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Academic Management</h1>
        <p className="text-[15px] leading-[23px] text-fg-2">Faculties, majors, modules and rooms: the lists students pick from in their profile, sessions and study rooms.</p>
      </div>

      <div role="tablist" aria-label="Academic data" className="flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t.value} role="tab" aria-selected={tab === t.value} onClick={() => choose(t.value)}
            className={`-mb-px flex h-10 items-center gap-2 border-b-2 px-3 text-sm font-bold transition-colors ${tab === t.value ? "border-primary text-primary-text" : "border-transparent text-fg-2 hover:text-fg"}`}>
            <Icon name={t.icon} size="sm" /> {t.label}
            {data && t.value !== "curriculum" && <span className="text-xs font-semibold text-fg-3">{data[t.value].length}</span>}
          </button>
        ))}
      </div>

      {notice.text && (
        <p role={notice.tone === "error" ? "alert" : "status"} className={`flex items-center gap-2 rounded-md border px-3 py-2.5 text-[13px] font-semibold ${notice.tone === "error" ? "border-live/25 bg-danger-soft text-live" : "border-success/25 bg-success-soft text-success-ink"}`}>
          <Icon name={notice.tone === "error" ? "alert" : "check"} size="sm" />
          {notice.text}
        </p>
      )}

      <section className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4 sm:p-5">
        {status === "loading" && <p className="flex items-center gap-2 py-10 text-sm text-fg-2"><Icon name="loader" size="sm" className="animate-spin" /> Loading…</p>}
        {status === "error" && (
          <div className="flex flex-col items-start gap-3 py-6 text-sm text-fg-2">
            <p>{adminErrorText(error, "We couldn't load the academic data.")}</p>
            <Button variant="outline" size="s" onClick={reload}>Try again</Button>
          </div>
        )}
        {status === "ready" && tab === "curriculum" && <Curriculum data={data} onChanged={reload} flash={flash} />}
        {status === "ready" && tab !== "curriculum" && (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <Input className="w-full sm:w-72" icon="search" placeholder={`Search ${TABS.find((t) => t.value === tab).label.toLowerCase()}`} aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
              <Button size="s" onClick={() => setDialog({ kind: tab, row: null })}><Icon name="plus" size="sm" /> Add {KIND_LABEL[tab].toLowerCase()}</Button>
            </div>
            {rows.length === 0 ? (
              <p className="py-10 text-center text-sm text-fg-2">{search ? "Nothing matches your search." : `No ${TABS.find((t) => t.value === tab).label.toLowerCase()} yet.`}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {rows.map((row) => {
                  const [title, meta] = describe(tab, row);
                  return (
                    <li key={row.id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-fg">{title}</p>
                        <p className="truncate text-xs text-fg-3">{meta}</p>
                      </div>
                      <Badge tone={row.isActive ? "neutral" : "off"}>{row.isActive ? "Active" : "Inactive"}</Badge>
                      <div className="flex gap-1.5">
                        <Button variant="outline" size="s" onClick={() => toggleActive(tab, row)}>{row.isActive ? "Deactivate" : "Activate"}</Button>
                        <Button variant="outline" size="s" aria-label={`Edit ${row.name}`} onClick={() => setDialog({ kind: tab, row })}><Icon name="pencil" size="sm" /></Button>
                        <Button variant="outline" size="s" aria-label={`Delete ${row.name}`} onClick={() => setDeleting({ kind: tab, row })}><Icon name="trash" size="sm" /></Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </section>

      {dialog && (
        <EntityDialog kind={dialog.kind} row={dialog.row} data={data} onClose={() => setDialog(null)}
          onSaved={(text) => { setDialog(null); flash(text); reload(); }} />
      )}
      {deleting && (
        <ConfirmDialog title={`Delete ${deleting.row.name}?`} confirmLabel="Delete" busy={busy} onCancel={() => setDeleting(null)} onConfirm={confirmDelete}
          message={`This can't be undone. If it's used by students, sessions or rooms the server refuses, and you can deactivate it instead.`} />
      )}
    </>
  );
}
