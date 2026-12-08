import { useEffect, useState } from "react";
import Logo from "../../Components/uiC/Logo.jsx";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import { HOME_BY_ROLE, PASSWORD_MIN, acceptOperatorInvitation, lookupOperatorInvitation } from "../../services/authService.js";

const ROLE_LABELS = { super_admin: "Super admin", admin: "Administrator", moderator: "Moderator" };

function passwordProblem(password) {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (new TextEncoder().encode(password).length > 72) return "Use at most 72 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use at least one letter and one number.";
  return "";
}

/**
 * /accept-invite#token=… — opened from the "You're invited to run TANAWAR" e-mail (Admin > Operators > Invite).
 * Shows who the invitation is for, lets them choose a password, then signs them in to the admin area.
 * The link works once and expires; the token stays after "#", so it never reaches a web server.
 */
export default function AcceptInviteP() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token"));
  const [invite, setInvite] = useState(null);
  const [state, setState] = useState(token ? "loading" : "invalid"); // loading | form | saving | invalid
  const [problem, setProblem] = useState(token ? "" : "This link is incomplete. Open it again from your email.");
  const [values, setValues] = useState({ password: "", confirm: "" });
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (!token) return;
    let active = true;
    lookupOperatorInvitation(token).then(
      (data) => {
        if (!active) return;
        setInvite(data);
        setState("form");
      },
      (err) => {
        if (!active) return;
        setProblem(err?.message || "This invitation link is invalid or has expired.");
        setState("invalid");
      },
    );
    return () => {
      active = false;
    };
  }, [token]);

  const set = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    const p = passwordProblem(values.password);
    if (p) next.password = p;
    if (values.confirm !== values.password) next.confirm = "The two passwords are different.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setState("saving");
    try {
      const user = await acceptOperatorInvitation(token, values.password);
      window.location.assign(HOME_BY_ROLE[user?.role] ?? HOME_BY_ROLE.admin);
    } catch (err) {
      if (err?.details?.fields?.password) {
        setErrors({ password: err.details.fields.password });
        setState("form");
      } else {
        setProblem(err?.message || "We couldn't activate your account. Please try again.");
        setState(err?.code === "INVITATION_INVALID" ? "invalid" : "form");
      }
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="px-5 py-4 sm:px-8">
        <a href="/" aria-label="TANAWAR home">
          <Logo imgClassName="h-7" />
        </a>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-8">
        <section className="flex w-full max-w-[460px] flex-col gap-4 rounded-[20px] border border-line bg-surface p-6 sm:p-8">
          <div className="flex flex-col items-center gap-3 text-center">
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-surface-2 text-primary-text">
              <Icon name={state === "invalid" ? "warning" : "shield"} size="lg" />
            </span>
            <h1 className="text-2xl font-extrabold text-fg">{state === "invalid" ? "Invitation unavailable" : "Join the TANAWAR team"}</h1>
            {state === "loading" && <p role="status" className="text-sm text-fg-2">Checking your invitation…</p>}
          </div>

          {problem && (
            <p role="alert" className="flex items-start gap-2 rounded-[10px] border border-live/25 bg-danger-soft px-3 py-2.5 text-[13px] font-semibold leading-[18px] text-live">
              <Icon name="alert" size="sm" className="mt-px" />
              {problem}
            </p>
          )}

          {invite && state !== "invalid" && (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-[14px] bg-surface-2 px-4 py-3 text-[13px]">
                <dt className="font-semibold text-fg-3">Name</dt>
                <dd className="font-bold text-fg">{invite.fullName}</dd>
                <dt className="font-semibold text-fg-3">Email</dt>
                <dd className="break-all text-fg">{invite.email}</dd>
                <dt className="font-semibold text-fg-3">Role</dt>
                <dd className="text-fg">{ROLE_LABELS[invite.role] ?? invite.role}</dd>
                <dt className="font-semibold text-fg-3">Login ID</dt>
                <dd className="font-mono font-bold text-fg">{invite.matricule}</dd>
              </dl>
              <p className="text-[13px] leading-[18px] text-fg-2">
                You sign in with the login ID above. Choose a password: at least 8 characters, with a letter and a number.
              </p>
              <form noValidate onSubmit={submit} className="flex flex-col gap-4">
                <Input
                  label="Password"
                  icon="lock"
                  type="password"
                  autoComplete="new-password"
                  value={values.password}
                  onChange={set("password")}
                  error={errors.password}
                  disabled={state === "saving"}
                />
                <Input
                  label="Confirm the password"
                  icon="lock"
                  type="password"
                  autoComplete="new-password"
                  value={values.confirm}
                  onChange={set("confirm")}
                  error={errors.confirm}
                  disabled={state === "saving"}
                />
                <Button type="submit" size="m" className="w-full" disabled={state === "saving"} aria-busy={state === "saving"}>
                  {state === "saving" ? "Activating…" : "Activate my account"}
                </Button>
              </form>
            </>
          )}

          {state === "invalid" && (
            <Button size="m" variant="outline" className="w-full" onClick={() => window.location.assign("/")}>
              Go to TANAWAR
            </Button>
          )}
        </section>
      </main>
    </div>
  );
}
