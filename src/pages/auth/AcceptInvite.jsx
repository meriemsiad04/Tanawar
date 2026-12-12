import { useEffect, useState } from "react";
import Logo from "../../Components/uiC/Logo.jsx";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import { HOME_BY_ROLE, PASSWORD_MIN, startSessionFromInvitation } from "../../services/authService.js";
import { OPERATOR_ROLES, acceptInvitation, lookupInvitation, systemErrorText } from "../../services/adminSystemService.js";

/**
 * /accept-invite#token=… — opened from an operator invitation e-mail. The person sets their password; the link works
 * once. After "#" the token never reaches a web server's logs.
 */
export default function AcceptInvite() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token"));
  const [invite, setInvite] = useState(null);
  const [state, setState] = useState(token ? "loading" : "invalid"); // loading | ready | saving | invalid
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    lookupInvitation(token).then(
      (data) => {
        setInvite(data);
        setState("ready");
      },
      (err) => {
        setError(systemErrorText(err) ?? "This invitation link is invalid or has expired.");
        setState("invalid");
      }
    );
  }, [token]);

  const submit = async (e) => {
    e.preventDefault();
    if (password.length < PASSWORD_MIN || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError(`Use at least ${PASSWORD_MIN} characters, with a letter and a number.`);
      return;
    }
    setState("saving");
    setError("");
    try {
      const user = startSessionFromInvitation(await acceptInvitation(token, password));
      window.location.assign(HOME_BY_ROLE[user?.role] ?? "/admin");
    } catch (err) {
      setError(systemErrorText(err) ?? err?.message ?? "Something went wrong. Please try again.");
      setState("ready");
    }
  };

  const invalid = state === "invalid";
  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="px-5 py-4 sm:px-8">
        <Logo imgClassName="h-7" />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-8">
        <form onSubmit={submit} className="flex w-full max-w-[440px] flex-col gap-4 rounded-[20px] border border-line bg-surface p-6 sm:p-8">
          <span className="inline-flex size-12 items-center justify-center self-center rounded-full bg-surface-2 text-primary-text">
            <Icon name={invalid ? "warning" : "shield"} size="lg" />
          </span>
          <h1 className="text-center text-2xl font-extrabold text-fg">{invalid ? "Invitation unavailable" : "Activate your account"}</h1>
          {state === "loading" && <p role="status" className="text-center text-sm text-fg-2">Checking your invitation…</p>}
          {invite && !invalid && (
            <>
              <p className="text-center text-sm leading-5 text-fg-2">
                Welcome, {invite.fullName}. You're joining TANAWAR as {OPERATOR_ROLES[invite.role]?.label.toLowerCase() ?? "an operator"}. Choose a password to
                activate your account.
              </p>
              <p className="rounded bg-surface-2 px-3 py-2 text-[13px] text-fg-2">
                Sign in with <strong className="text-fg">{invite.matricule}</strong> and this password.
              </p>
              <Input label="New password" icon="lock" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
            </>
          )}
          {error && (
            <p role="alert" className="text-center text-[13px] font-semibold text-live">
              {error}
            </p>
          )}
          {invalid ? (
            <Button size="m" className="w-full" onClick={() => window.location.assign("/")}>Back to TANAWAR</Button>
          ) : (
            <Button type="submit" size="m" className="w-full" disabled={state !== "ready" || !password} aria-busy={state === "saving"}>
              {state === "saving" ? "Activating…" : "Activate and sign in"}
            </Button>
          )}
        </form>
      </main>
    </div>
  );
}
