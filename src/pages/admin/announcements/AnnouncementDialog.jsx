import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../../../Components/uiC/Button.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import Input from "../../../Components/uiC/Input.jsx";
import Select from "../../../Components/uiC/Select.jsx";
import TextArea from "../../../Components/uiC/TextArea.jsx";
import { useDialog } from "../../../hooks/useDialog.js";
import {
  CATEGORIES,
  LIMITS,
  PRIORITIES,
  createAnnouncement,
  fromInputValue,
  toInputValue,
  updateAnnouncement,
  validateAnnouncement,
} from "../../../services/announcementsService.js";
import { adminErrorText } from "../students/format.js";

const CATEGORY_OPTIONS = Object.entries(CATEGORIES).map(([value, c]) => ({ value, label: c.label }));
const PRIORITY_OPTIONS = Object.entries(PRIORITIES).map(([value, p]) => ({ value, label: p.label }));

/**
 * Create or edit an announcement. `announcement` null = new. `facets` ({ faculties, levels }) comes from the list.
 * New: "Save draft" or "Publish now". Editing: "Save changes" (a live announcement is updated for students at once).
 * Validation here is for comfort; the server checks everything again and its field errors are shown under the fields.
 */
export default function AnnouncementDialog({ announcement, facets, onClose, onSaved }) {
  const panelRef = useRef(null);
  const titleId = useId();
  const editing = Boolean(announcement);
  const [values, setValues] = useState(() => ({
    title: announcement?.title ?? "",
    body: announcement?.body ?? "",
    category: announcement?.category ?? "general",
    priority: announcement?.priority ?? "normal",
    facultyId: announcement?.audience.facultyId == null ? "" : String(announcement.audience.facultyId),
    levels: announcement?.audience.levels ?? [],
    expiresAt: toInputValue(announcement?.expiresAt),
  }));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const onKeyDown = useDialog(panelRef, () => !busy && onClose());

  const set = (name) => (e) => {
    setValues((v) => ({ ...v, [name]: e.target.value }));
    setErrors((er) => ({ ...er, [name]: undefined }));
  };
  const toggleLevel = (level) =>
    setValues((v) => ({ ...v, levels: v.levels.includes(level) ? v.levels.filter((l) => l !== level) : [...v.levels, level] }));

  const save = async (publish) => {
    // An expiry that isn't being changed may already be past (editing an expired announcement): only check a changed one.
    const unchangedExpiry = editing && fromInputValue(values.expiresAt) === (announcement.expiresAt ? new Date(announcement.expiresAt).toISOString() : null);
    const found = validateAnnouncement({ ...values, expiresAt: unchangedExpiry ? "" : values.expiresAt });
    setErrors(found);
    setError("");
    if (Object.keys(found).length) return;
    const body = {
      title: values.title,
      body: values.body,
      category: values.category,
      priority: values.priority,
      audience: { facultyId: values.facultyId === "" ? null : Number(values.facultyId), levels: values.levels },
      expiresAt: fromInputValue(values.expiresAt),
    };
    setBusy(true);
    try {
      const saved = editing ? await updateAnnouncement(announcement.id, body) : await createAnnouncement({ ...body, publish });
      onSaved(saved, editing ? "Announcement updated." : publish ? "Announcement published to students." : "Draft saved.");
    } catch (err) {
      if (err?.details?.fields) setErrors(err.details.fields);
      else setError(adminErrorText(err, "The announcement couldn't be saved. Please try again."));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" onKeyDown={onKeyDown}>
      <div aria-hidden="true" onClick={() => !busy && onClose()} className="animate-overlay-in fixed inset-0 bg-ink/60 backdrop-blur-md dark:bg-black/60" />
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save(false);
        }}
        className="animate-dialog-in relative flex max-h-[92dvh] w-full max-w-[600px] flex-col gap-4 overflow-y-auto rounded-md border border-line bg-surface p-6 shadow-pop outline-none"
      >
        <div className="flex flex-col gap-1.5">
          <h2 id={titleId} className="text-xl font-extrabold leading-7 text-fg">{editing ? "Edit announcement" : "New announcement"}</h2>
          <p className="text-sm leading-5 text-fg-2">
            {editing && announcement.state === "live"
              ? "This announcement is live: students see your changes as soon as you save."
              : "Students only see it once it is published."}
          </p>
        </div>

        <Input label="Title" placeholder="e.g. Exam timetable is online" maxLength={LIMITS.title[1]} value={values.title} onChange={set("title")} error={errors.title} disabled={busy} autoComplete="off" />
        <TextArea label="Message" rows={5} max={LIMITS.body} value={values.body} onChange={set("body")} error={errors.body} disabled={busy} placeholder="What do students need to know?" />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select label="Category" value={values.category} onChange={set("category")} options={CATEGORY_OPTIONS} error={errors.category} disabled={busy} />
          <Select label="Priority" value={values.priority} onChange={set("priority")} options={PRIORITY_OPTIONS} error={errors.priority} disabled={busy} />
        </div>

        <fieldset className="flex flex-col gap-3 rounded-md border border-line p-4" disabled={busy}>
          <legend className="px-1 text-[13px] font-bold text-fg">Who sees it</legend>
          <Select
            label="Faculty"
            value={values.facultyId}
            onChange={set("facultyId")}
            options={(facets?.faculties ?? []).map((f) => ({ value: String(f.id), label: f.name }))}
            placeholder="All faculties"
            emptyOption
          />
          <div className="flex flex-col gap-1.5">
            <p id="audience-levels" className="text-[13px] font-bold leading-[18px] text-fg">Levels</p>
            <div role="group" aria-labelledby="audience-levels" className="flex flex-wrap gap-2">
              {(facets?.levels ?? []).map((level) => {
                const on = values.levels.includes(level);
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleLevel(level)}
                    className={`h-[30px] cursor-pointer rounded-full px-3 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 ${
                      on ? "bg-primary text-white" : "border border-line-strong bg-surface text-fg-2 hover:bg-surface-2 hover:text-fg"
                    }`}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
            <p className="text-xs leading-4 text-fg-3">
              {values.levels.length || values.facultyId ? "Only students matching the faculty and one of the levels." : "No faculty or level chosen: every student sees it."}
            </p>
          </div>
          {errors.audience && <p role="alert" className="text-xs font-semibold text-live">{errors.audience}</p>}
        </fieldset>

        <div className="flex flex-col gap-1">
          <Input label="Expires (optional)" type="datetime-local" icon="clock" value={values.expiresAt} onChange={set("expiresAt")} error={errors.expiresAt} disabled={busy} />
          <p className="text-xs leading-4 text-fg-3">After this moment the announcement disappears from the student dashboard. Leave empty to keep it until you unpublish it.</p>
        </div>

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded border border-live/25 bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-live">
            <Icon name="alert" size="sm" className="mt-px" />
            {error}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2.5">
          <Button variant="outline" size="s" onClick={onClose} disabled={busy}>Cancel</Button>
          {editing ? (
            <Button type="submit" size="s" disabled={busy} aria-busy={busy}>
              {busy && <Icon name="loader" size="sm" className="animate-spin" />} Save changes
            </Button>
          ) : (
            <>
              <Button type="submit" variant="outline" size="s" disabled={busy}>Save draft</Button>
              <Button size="s" disabled={busy} aria-busy={busy} onClick={() => save(true)}>
                {busy && <Icon name="loader" size="sm" className="animate-spin" />} Publish now
              </Button>
            </>
          )}
        </div>
      </form>
    </div>,
    document.body
  );
}
