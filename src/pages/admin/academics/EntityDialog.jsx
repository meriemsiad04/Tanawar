import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../../../Components/uiC/Button.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import Input from "../../../Components/uiC/Input.jsx";
import Select from "../../../Components/uiC/Select.jsx";
import Switch from "../../../Components/uiC/Switch.jsx";
import { useDialog } from "../../../hooks/useDialog.js";
import { KIND_LABEL, saveEntity } from "../../../services/academicsService.js";
import { adminErrorText } from "../students/format.js";

const NO_FACULTY = "none";

/** Add or edit a faculty, major, module or room. `row` is null when adding. Mount only while open. */
export default function EntityDialog({ kind, row, data, onClose, onSaved }) {
  const panelRef = useRef(null);
  const titleId = useId();
  const adding = !row;
  const [values, setValues] = useState({
    code: row?.code ?? "",
    name: row?.name ?? "",
    facultyId: row?.facultyId != null ? String(row.facultyId) : kind === "locations" ? NO_FACULTY : "",
    levels: row?.levels ?? [],
    departmentId: "",
    isActive: row?.isActive ?? true,
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const onKeyDown = useDialog(panelRef, () => !busy && onClose());
  const label = KIND_LABEL[kind];

  const change = (patch) => {
    setValues((v) => ({ ...v, ...patch }));
    setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])) }));
  };
  const facultyOptions = [
    ...(kind === "locations" ? [{ value: NO_FACULTY, label: "No faculty (shared)" }] : []),
    ...data.faculties.filter((f) => f.isActive || String(f.id) === values.facultyId).map((f) => ({ value: String(f.id), label: f.name })),
  ];

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const body = {};
    if (kind === "faculties" || kind === "modules") body.code = values.code;
    body.name = values.name;
    if (kind === "departments") body.facultyId = values.facultyId ? Number(values.facultyId) : null;
    if (kind === "locations") body.facultyId = values.facultyId === NO_FACULTY ? null : Number(values.facultyId);
    if (kind === "modules") body.levels = values.levels;
    if (kind === "modules" && adding) body.departmentId = values.departmentId ? Number(values.departmentId) : null;
    if (!adding) body.isActive = values.isActive;
    setBusy(true);
    try {
      await saveEntity(kind, row?.id ?? null, body);
      onSaved(`${label} ${adding ? "added" : "saved"}.`);
    } catch (err) {
      if (err?.details?.fields ?? err?.fields) setErrors(err.details?.fields ?? err.fields);
      else setError(adminErrorText(err, `The ${label.toLowerCase()} couldn't be saved. Please try again.`));
      setBusy(false);
    }
  };

  const toggleLevel = (level) =>
    change({ levels: values.levels.includes(level) ? values.levels.filter((l) => l !== level) : [...values.levels, level] });

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" onKeyDown={onKeyDown}>
      <div aria-hidden="true" onClick={() => !busy && onClose()} className="animate-overlay-in fixed inset-0 bg-ink/60 backdrop-blur-md dark:bg-black/60" />
      <form ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} noValidate onSubmit={submit}
        className="animate-dialog-in relative flex max-h-[92dvh] w-full max-w-[460px] flex-col gap-4 overflow-y-auto rounded-md border border-line bg-surface p-6 shadow-pop outline-none">
        <h2 id={titleId} className="text-xl font-extrabold leading-7 text-fg">{adding ? `Add a ${label.toLowerCase()}` : `Edit ${label.toLowerCase()}`}</h2>

        {(kind === "departments" || kind === "locations") && (
          <Select label="Faculty" required={kind === "departments"} icon="cap" value={values.facultyId} onChange={(e) => change({ facultyId: e.target.value })}
            options={facultyOptions} placeholder="Select a faculty" error={errors.facultyId} disabled={busy} />
        )}
        {(kind === "faculties" || kind === "modules") && (
          <Input label="Code" placeholder={kind === "faculties" ? "e.g. INELEC" : "e.g. ALGO1"} maxLength={20} value={values.code} error={errors.code} disabled={busy}
            autoComplete="off" onChange={(e) => change({ code: e.target.value.toUpperCase() })} />
        )}
        <Input label="Name" placeholder={`${label} name`} maxLength={kind === "departments" ? 200 : 120} value={values.name} error={errors.name} disabled={busy}
          autoComplete="off" onChange={(e) => change({ name: e.target.value })} />

        {kind === "modules" && adding && (
          <Select label="Field (major)" required icon="cap" value={values.departmentId} onChange={(e) => change({ departmentId: e.target.value })}
            options={data.departments.filter((d) => d.isActive).map((d) => ({ value: String(d.id), label: d.name }))}
            placeholder="Select a field" error={errors.departmentId} disabled={busy} />
        )}
        {kind === "modules" && (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-[13px] font-bold leading-[18px] text-fg">Year of study{adding ? " *" : "s taught"}</legend>
            <div className="flex flex-wrap gap-2">
              {data.levels.map((level) => {
                const on = values.levels.includes(level);
                return (
                  <button key={level} type="button" aria-pressed={on} disabled={busy} onClick={() => toggleLevel(level)}
                    className={`h-8 rounded-full border px-3 text-[13px] font-bold transition-colors ${on ? "border-primary bg-primary text-white" : "border-line text-fg-2 hover:bg-surface-2"}`}>
                    {level}
                  </button>
                );
              })}
            </div>
            {errors.levels && <p className="text-xs font-semibold text-live">{errors.levels}</p>}
            {!adding && <p className="text-xs leading-4 text-fg-3">Removing a level also removes this module from every major's curriculum at that level.</p>}
          </fieldset>
        )}

        {!adding && (
          <label className="flex items-center justify-between gap-3 rounded-md border border-line p-3 text-sm">
            <span>
              <span className="block font-semibold text-fg">Active</span>
              <span className="block text-xs text-fg-3">Inactive entries are hidden from students' lists but kept in existing sessions and profiles.</span>
            </span>
            <Switch checked={values.isActive} onChange={(isActive) => change({ isActive })} disabled={busy} aria-label="Active" />
          </label>
        )}

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded border border-live/25 bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-live">
            <Icon name="alert" size="sm" className="mt-px" />
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2.5">
          <Button variant="outline" size="s" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" size="s" disabled={busy} aria-busy={busy}>
            {busy && <Icon name="loader" size="sm" className="animate-spin" />} {adding ? "Add" : "Save"}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
