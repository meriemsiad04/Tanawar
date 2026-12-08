import { useState } from "react";
import AuthLayout from "../../layouts/AuthLayout.jsx";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import { EMAIL_PATTERN, MATRICULE_PATTERN, requestPasswordReset } from "../../services/authService.js";

/**
 * "Forgot password?" pop-up (opened from the sign-in pop-up). Sends a reset link to the account's e-mail.
 * The answer never says whether the account exists: the same confirmation is shown either way.
 * Props: open, onClose, onBackToSignIn.
 */
export default function ForgetPsw({ open, onClose, onBackToSignIn }) {
  const [identifier, setIdentifier] = useState("");
  const [error, setError] = useState("");
  const [state, setState] = useState("form"); // form | sending | sent

  const close = () => {
    if (state === "sending") return;
    onClose?.();
    setState("form");
    setError("");
  };

  const submit = async (e) => {
    e.preventDefault();
    const value = identifier.trim();
    if (!MATRICULE_PATTERN.test(value) && !EMAIL_PATTERN.test(value.toLowerCase())) {
      setError("Enter your matricule (digits only) or the email address of your account.");
      return;
    }
    setError("");
    setState("sending");
    try {
      await requestPasswordReset(value);
      setState("sent");
    } catch (err) {
      setError(
        err?.code === "RATE_LIMITED"
          ? "You asked several times already. Check your inbox, or try again in a few minutes."
          : err?.code === "NOT_CONFIGURED"
            ? "Password reset needs the server (VITE_API_URL is not set in this build)."
            : err?.message || "We couldn't send the link. Please try again.",
      );
      setState("form");
    }
  };

  return (
    <AuthLayout
      open={open}
      onClose={close}
      busy={state === "sending"}
      title="Reset your password"
      subtitle="We'll email you a link to choose a new one."
    >
      {state === "sent" ? (
        <div className="flex flex-col items-center gap-3 px-5 pb-6 pt-5 text-center sm:px-6">
          <span className="inline-flex size-12 items-center justify-center rounded-full bg-surface-2 text-primary-text">
            <Icon name="mail" size="lg" />
          </span>
          <p role="status" className="text-sm leading-5 text-fg-2">
            If an account matches <b className="text-fg">{identifier.trim()}</b>, a reset link is on its way to its email
            address. The link works once, for 30 minutes.
          </p>
          <p className="text-[13px] leading-[18px] text-fg-3">Nothing arrived? Check your spam folder, or ask again in a few minutes.</p>
          <Button size="m" className="mt-1 w-full" onClick={() => { setState("form"); onBackToSignIn?.(); }}>
            Back to sign in
          </Button>
        </div>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4 px-5 pb-5 pt-5 sm:px-6">
          <Input
            label="Matricule or email"
            icon="user"
            autoComplete="username"
            placeholder="e.g. 202131012345"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            error={error}
            disabled={state === "sending"}
          />
          <Button type="submit" size="m" className="w-full" disabled={state === "sending"} aria-busy={state === "sending"}>
            {state === "sending" ? "Sending…" : "Send reset link"}
          </Button>
          <button
            type="button"
            onClick={onBackToSignIn}
            className="cursor-pointer self-center text-[13px] font-bold leading-[18px] text-primary-text hover:underline focus-visible:underline focus-visible:outline-none"
          >
            Back to sign in
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
