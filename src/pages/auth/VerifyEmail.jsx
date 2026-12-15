import { useState } from "react";
import Logo from "../../Components/uiC/Logo.jsx";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import { HOME_BY_ROLE, getSession, verifyEmail } from "../../services/authService.js";

/**
 * /verify-email#token=… — opened from the "confirm your email" message. Confirming takes a click:
 * the link works only once, and mail scanners that open links must not use it up.
 */
export default function VerifyEmail() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token"));
  const [state, setState] = useState("ready"); // ready | loading | done
  const [error, setError] = useState(token ? "" : "This link is incomplete. Open it again from your email.");

  const confirm = async () => {
    setState("loading");
    setError("");
    try {
      await verifyEmail(token);
      setState("done");
    } catch (err) {
      setError(err?.message || "Something went wrong. Please try again.");
      setState("ready");
    }
  };

  const done = state === "done";
  const home = HOME_BY_ROLE[getSession()?.user?.role] ?? "/";

  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="px-5 py-4 sm:px-8">
        <Logo imgClassName="h-7" />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-8">
        <section className="flex w-full max-w-[440px] flex-col items-center gap-4 rounded-[20px] border border-line bg-surface p-6 text-center sm:p-8">
          <span className="inline-flex size-12 items-center justify-center rounded-full bg-surface-2 text-primary-text">
            <Icon name={done ? "check" : "mail"} size="lg" />
          </span>
          <h1 className="text-2xl font-extrabold text-fg">{done ? "Email confirmed" : "Confirm your email"}</h1>
          <p role="status" className="text-sm leading-5 text-fg-2">
            {done ? "Your email address is confirmed." : "Press the button to confirm this address for your TANAWAR account."}
          </p>
          {error && (
            <p role="alert" className="text-[13px] font-semibold text-live">
              {error}
            </p>
          )}
          {done ? (
            <Button size="m" className="w-full" onClick={() => window.location.assign(home)}>
              Continue
            </Button>
          ) : (
            <Button size="m" className="w-full" onClick={confirm} disabled={!token || state === "loading"} aria-busy={state === "loading"}>
              {state === "loading" ? "Confirming…" : "Confirm my email"}
            </Button>
          )}
        </section>
      </main>
    </div>
  );
}
