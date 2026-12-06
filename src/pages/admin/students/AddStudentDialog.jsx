import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../../../Components/uiC/Button.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import Input from "../../../Components/uiC/Input.jsx";
import { useDialog } from "../../../hooks/useDialog.js";
import { addStudent, validateNewStudent } from "../../../services/adminStudentsService.js";
import { adminErrorText } from "./format.js";

const EMPTY = { fullName: "", matricule: "", email: "" };

/** Admin adds a verified student by hand, then gets the one-time password to pass on to them. */
export default function AddStudentDialog({ onClose, onAdded }) {
  const panelRef = useRef(null);
  const titleId = useId();
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null); // { fullName, matricule, password }
  const [copied, setCopied] = useState(false);
  const onKeyDown = useDialog(panelRef, () => !busy && !created && onClose());

  const field = (name) => ({
    value: values[name],
    error: errors[name],
    disabled: busy,
    autoComplete: "off",
    onChange: (e) => {
      setValues((v) => ({ ...v, [name]: e.target.value }));
      setErrors((er) => ({ ...er, [name]: undefined }));
    },
  });

  const submit = async (e) => {
    e.preventDefault();
    const found = validateNewStudent(values);
    setErrors(found);
    setError("");
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const { password } = await addStudent(values);
      setCreated({ fullName: values.fullName.trim(), matricule: values.matricule.trim(), password });
      onAdded(`${values.fullName.trim()} was added and can sign in.`);
    } catch (err) {
      const taken = { MATRICULE_TAKEN: "matricule", EMAIL_TAKEN: "email" }[err?.code];
      if (taken) setErrors({ [taken]: err.message });
      else if (err?.details?.fields) setErrors(err.details.fields);
      else setError(adminErrorText(err, "The student couldn't be added. Please try again."));
    }
    setBusy(false);
  };

  const copy = () =>
    navigator.clipboard.writeText(created.password).then(
      () => setCopied(true),
      () => setError("Copying failed. Select the password and copy it yourself."),
    );

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" onKeyDown={onKeyDown}>
      {/* No close on the backdrop once the password is showing: it can't be shown again. */}
      <div aria-hidden="true" onClick={() => !busy && !created && onClose()} className="animate-overlay-in fixed inset-0 bg-ink/60 backdrop-blur-md dark:bg-black/60" />
      <form
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        noValidate
        onSubmit={submit}
        className="animate-dialog-in relative flex max-h-[92dvh] w-full max-w-[460px] flex-col gap-4 overflow-y-auto rounded-md border border-line bg-surface p-6 shadow-pop outline-none"
      >
        <div className="flex flex-col gap-1.5">
          <h2 id={titleId} className="text-xl font-extrabold leading-7 text-fg">{created ? "Student added" : "Add a student"}</h2>
          <p className="text-sm leading-5 text-fg-2">
            {created
              ? `Give ${created.fullName} this password. It's shown only now. They sign in with their matricule.`
              : "The account is verified straight away, so only add students you have checked. You'll get a password to give them."}
          </p>
        </div>

        {created ? (
          <dl className="flex flex-col gap-3 rounded-md border border-line p-4 text-sm">
            <div>
              <dt className="text-xs font-semibold text-fg-3">Matricule</dt>
              <dd className="font-mono font-semibold text-fg">{created.matricule}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-fg-3">Password</dt>
              <dd className="select-all break-all font-mono text-base font-bold text-fg">{created.password}</dd>
            </div>
          </dl>
        ) : (
          <>
            <Input label="Full name" placeholder="First and last name" maxLength={80} {...field("fullName")} />
            <Input label="Matricule" placeholder="8 to 14 digits" inputMode="numeric" maxLength={14} {...field("matricule")} />
            <Input label="Email" type="email" maxLength={254} {...field("email")} />
          </>
        )}

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded border border-live/25 bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-live">
            <Icon name="alert" size="sm" className="mt-px" />
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2.5">
          {created ? (
            <>
              <Button variant="outline" size="s" onClick={copy}>{copied ? "Copied" : "Copy password"}</Button>
              <Button size="s" onClick={onClose}>Done</Button>
            </>
          ) : (
            <>
              <Button variant="outline" size="s" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button type="submit" size="s" disabled={busy} aria-busy={busy}>
                {busy && <Icon name="loader" size="sm" className="animate-spin" />} Add student
              </Button>
            </>
          )}
        </div>
      </form>
    </div>,
    document.body
  );
}
