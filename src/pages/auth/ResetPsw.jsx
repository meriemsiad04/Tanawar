import { useState } from "react";
import Logo from "../../Components/uiC/Logo.jsx";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import { PASSWORD_MIN, resetPassword } from "../../services/authService.js";

/** Same rule as sign-up and the server (backend/src/auth/validate.js). */
function passwordProblem(password) {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (new TextEncoder().encode(password).length > 72) return "Use at most 72 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use at least one letter and one number.";
  return "";
}

/**
 * /reset-password#token=… — opened from the "reset your password" e-mail. The token stays after "#", so it is never
 * sent to a web server. Choosing a new password signs every device out; the student then signs in again.
 */
export default function ResetPsw() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token"));
  const [values, setValues] = useState({ password: "", confirm: "" });
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(token ? "" : "This link is incomplete. Open it again from your email.");
  const [state, setState] = useState("form"); // form | saving | done

  const set = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    const problem = passwordProblem(values.password);
    if (problem) next.password = problem;
    if (values.confirm !== values.password) next.confirm = "The two passwords are different.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setFormError("");
    setState("saving");
    try {
      await resetPassword(token, values.password);
      setState("done");
    } catch (err) {
      if (err?.details?.fields?.password) setErrors({ password: err.details.fields.password });
      else setFormError(err?.message || "We couldn't change your password. Please try again.");
      setState("form");
    }
  };

  const done = state === "done";
  const toggle = (
    <button
      type="button"
      onClick={() => setShow((s) => !s)}
      aria-label={show ? "Hide password" : "Show password"}
      className="inline-flex cursor-pointer text-fg-3 hover:text-fg focus-visible:outline-none"
    >
      <Icon name={show ? "eyeOff" : "eye"} size="sm" />
    </button>
  );

  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="px-5 py-4 sm:px-8">
        <a href="/" aria-label="TANAWAR home">
          <Logo imgClassName="h-7" />
        </a>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-8">
        <section className="flex w-full max-w-[440px] flex-col gap-4 rounded-[20px] border border-line bg-surface p-6 sm:p-8">
          <div className="flex flex-col items-center gap-3 text-center">
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-surface-2 text-primary-text">
              <Icon name={done ? "check" : "key"} size="lg" />
            </span>
            <h1 className="text-2xl font-extrabold text-fg">{done ? "Password changed" : "Choose a new password"}</h1>
            <p role="status" className="text-sm leading-5 text-fg-2">
              {done
                ? "Your password is changed and every device was signed out. Sign in with the new one."
                : "At least 8 characters, with a letter and a number."}
            </p>
          </div>

          {formError && (
            <p role="alert" className="flex items-start gap-2 rounded-[10px] border border-live/25 bg-danger-soft px-3 py-2.5 text-[13px] font-semibold leading-[18px] text-live">
              <Icon name="alert" size="sm" className="mt-px" />
              {formError}
            </p>
          )}

          {done ? (
            <Button size="m" className="w-full" onClick={() => window.location.assign("/")}>
              Go to sign in
            </Button>
          ) : (
            <form noValidate onSubmit={submit} className="flex flex-col gap-4">
              <Input
                label="New password"
                icon="lock"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                value={values.password}
                onChange={set("password")}
                error={errors.password}
                trailing={toggle}
                disabled={!token || state === "saving"}
              />
              <Input
                label="Confirm the new password"
                icon="lock"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                value={values.confirm}
                onChange={set("confirm")}
                error={errors.confirm}
                disabled={!token || state === "saving"}
              />
              <Button type="submit" size="m" className="w-full" disabled={!token || state === "saving"} aria-busy={state === "saving"}>
                {state === "saving" ? "Saving…" : "Change password"}
              </Button>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
