import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../uiC/Button.jsx";
import Input from "../uiC/Input.jsx";
import Dropdown from "../uiC/Dropdown.jsx";
import { useDialog } from "../../hooks/useDialog.js";
import { getClassroomModules } from "../../services/classroomsService.js";

const INITIAL = {
  title: "",
  module: "",
  description: "",
  startNow: true,
  startsAt: "",
  duration: 60,
  meetingLink: "",
};

export default function CreateClassroomModal({ onClose, onCreate }) {
  const panelRef = useRef(null);
  const handleKeyDown = useDialog(panelRef, onClose);

  const [form, setForm] = useState(INITIAL);
  const [modules, setModules] = useState([]);
  const [modulesLoading, setModulesLoading] = useState(true);
  const [modulesError, setModulesError] = useState("");
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;

    getClassroomModules()
      .then((items) => {
        if (!active) return;
        setModules(items);
        setModulesError(items.length ? "" : "No modules are available for your academic profile.");
      })
      .catch(() => {
        if (active) setModulesError("Unable to load your modules. Please try again.");
      })
      .finally(() => {
        if (active) setModulesLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const update = (name, value) => {
    setForm((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: "" }));
    setSubmitError("");
  };

  const validate = () => {
    const next = {};

    if (form.title.trim().length < 3 || form.title.trim().length > 100) {
      next.title = "Title must contain between 3 and 100 characters.";
    }

    if (!form.module) {
      next.module = "Choose a module.";
    }

    if (!Number.isInteger(Number(form.duration)) ||
        Number(form.duration) < 15 ||
        Number(form.duration) > 480) {
      next.duration = "Duration must be between 15 and 480 minutes.";
    }

    if (form.description.trim().length > 500) {
      next.description = "Maximum 500 characters.";
    }

    if (!form.meetingLink.trim()) {
      next.meetingLink = "Meeting link is required.";
    } else {
      try {
        const url = new URL(form.meetingLink.trim());
        if (url.protocol !== "https:" || !url.hostname ||
            form.meetingLink.trim().length > 500) {
          next.meetingLink = "Enter a valid HTTPS meeting link.";
        }
      } catch {
        next.meetingLink = "Enter a valid HTTPS meeting link.";
      }
    }

    if (!form.startNow) {
      if (!form.startsAt) {
        next.startsAt = "Choose a date and time.";
      } else if (new Date(form.startsAt) <= new Date()) {
        next.startsAt = "Choose a future date and time.";
      }
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy || !validate()) return;

    setBusy(true);
    setSubmitError("");

    try {
      const payload = {
        title: form.title.trim(),
        module: form.module,
        description: form.description.trim(),
        startNow: form.startNow,
        duration: Number(form.duration),
        meetingLink: form.meetingLink.trim(),
        ...(form.startNow
          ? {}
          : { startsAt: new Date(form.startsAt).toISOString() }),
      };

      await onCreate(payload);
    } catch (error) {
      const fields = error?.details?.fields ?? error?.fields;
      if (fields && typeof fields === "object") {
        setErrors((current) => ({ ...current, ...fields }));
      } else {
        setSubmitError(error?.message || "Unable to create the classroom.");
      }
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/55 p-3 sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose?.();
      }}
    >
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-classroom-title"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="my-auto w-full max-w-[680px] rounded-[22px] border border-line bg-surface p-5 shadow-2xl outline-none sm:p-7"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h2
              id="create-classroom-title"
              className="font-serif text-2xl font-bold text-fg"
            >
              Create a classroom
            </h2>
            <p className="mt-1 text-sm text-fg-2">
              Create an online study space for students in your field.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="rounded-lg px-3 py-2 text-xl text-fg-2 hover:bg-surface-2 disabled:opacity-50"
          >
            ×
          </button>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-5">
          <Input
            label="Classroom title"
            name="title"
            value={form.title}
            onChange={(event) => update("title", event.target.value)}
            placeholder="Example: Revision session - Algorithms"
            maxLength={100}
            error={errors.title}
            required
          />

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-fg">
              Module <span className="text-live">*</span>
            </label>
            <Dropdown
              value={form.module}
              onChange={(value) => update("module", value)}
              options={modules}
              placeholder={
                modulesLoading ? "Loading your modules..." : "Choose a module"
              }
              disabled={modulesLoading || modules.length === 0 || busy}
              error={errors.module || modulesError}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="classroom-description" className="text-sm font-semibold text-fg">
              Description <span className="font-normal text-fg-2">(optional)</span>
            </label>
            <textarea
              id="classroom-description"
              value={form.description}
              onChange={(event) => update("description", event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="What will you study during this classroom?"
              className="w-full resize-y rounded-xl border border-line bg-surface px-4 py-3 text-sm text-fg outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
            <p className="text-right text-xs text-fg-2">
              {form.description.length}/500
            </p>
            {errors.description && (
              <p className="text-xs font-semibold text-live">{errors.description}</p>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <p className="text-sm font-semibold text-fg">When does it start?</p>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  update("startNow", true);
                  update("startsAt", "");
                }}
                className={`rounded-xl border px-3 py-3 text-sm font-bold transition ${
                  form.startNow
                    ? "border-primary bg-primary/10 text-primary-text"
                    : "border-line bg-surface text-fg-2 hover:bg-surface-2"
                }`}
              >
                Start now
              </button>

              <button
                type="button"
                onClick={() => update("startNow", false)}
                className={`rounded-xl border px-3 py-3 text-sm font-bold transition ${
                  !form.startNow
                    ? "border-primary bg-primary/10 text-primary-text"
                    : "border-line bg-surface text-fg-2 hover:bg-surface-2"
                }`}
              >
                Schedule
              </button>
            </div>

            {!form.startNow && (
              <Input
                label="Start date and time"
                type="datetime-local"
                value={form.startsAt}
                onChange={(event) => update("startsAt", event.target.value)}
                error={errors.startsAt}
                required
              />
            )}
          </div>

          <Input
            label="Duration (minutes)"
            type="number"
            min={15}
            max={480}
            step={5}
            value={form.duration}
            onChange={(event) => update("duration", event.target.value)}
            error={errors.duration}
            required
          />

          <Input
            label="Meeting link (Google Meet or Jitsi)"
            type="url"
            value={form.meetingLink}
            onChange={(event) => update("meetingLink", event.target.value)}
            placeholder="https://meet.google.com/..."
            error={errors.meetingLink}
            required
          />

          {submitError && (
            <p role="alert" className="rounded-xl bg-live/10 p-3 text-sm font-semibold text-live">
              {submitError}
            </p>
          )}

          <div className="flex flex-col-reverse justify-end gap-3 border-t border-line pt-5 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              size="m"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="m"
              disabled={busy || modulesLoading || modules.length === 0}
            >
              {busy ? "Creating..." : "Create classroom"}
            </Button>
          </div>
        </form>
      </section>
    </div>,
    document.body
  );
}
