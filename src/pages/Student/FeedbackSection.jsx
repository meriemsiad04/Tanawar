import { useCallback, useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import Input from "../../Components/uiC/Input.jsx";
import TextArea from "../../Components/uiC/TextArea.jsx";
import { useAsync } from "../../hooks/useAsync.js";
import { FEEDBACK_STATUS, FEEDBACK_TYPES, LIMITS, getMyFeedback, sendFeedback, validateFeedback } from "../../services/feedbackService.js";

const EMPTY = { type: "feedback", subject: "", message: "" };
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/**
 * Help page → "Send feedback": feedback, suggestions and bug reports for the TANAWAR team, and the student's own
 * submissions with their status and the team's replies. Contract: docs/announcements-feedback.md.
 */
export default function FeedbackSection() {
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const mine = useAsync(useCallback(() => getMyFeedback(), []));

  const set = (name) => (e) => {
    setValues((v) => ({ ...v, [name]: e.target.value }));
    setErrors((er) => ({ ...er, [name]: undefined }));
    setSent(false);
  };

  const submit = async (e) => {
    e.preventDefault();
    const found = validateFeedback(values);
    setErrors(found);
    setError("");
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await sendFeedback(values);
      setValues(EMPTY);
      setSent(true);
      mine.reload();
    } catch (err) {
      if (err?.details?.fields) setErrors(err.details.fields);
      else if (err?.code === "NOT_CONFIGURED") setError("Feedback isn’t available right now. Please try again later.");
      else setError(err?.message || "We couldn’t send your message. Please try again.");
    }
    setBusy(false);
  };

  const list = mine.data ?? [];

  return (
    <section id="feedback" aria-labelledby="feedback-title" className="flex scroll-mt-24 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="feedback-title" className="text-xl font-extrabold leading-7 text-fg">Send feedback</h2>
        <p className="text-sm leading-5 text-fg-2">Share an idea, tell us what you think or report a bug. The team reads everything and answers here.</p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 rounded-[20px] border border-line bg-surface p-[22px]">
          <fieldset className="flex flex-col gap-2" disabled={busy}>
            <legend className="mb-1.5 text-[13px] font-bold leading-[18px] text-fg">What are you sending?</legend>
            <div className="grid grid-cols-3 gap-2">
              {Object.entries(FEEDBACK_TYPES).map(([value, t]) => {
                const on = values.type === value;
                return (
                  <label
                    key={value}
                    className={`flex cursor-pointer flex-col items-center gap-1 rounded-[14px] border px-2 py-3 text-center text-[13px] font-bold transition-colors focus-within:ring-4 focus-within:ring-primary/20 ${
                      on ? "border-primary bg-primary-soft text-primary-text" : "border-line-strong text-fg-2 hover:bg-surface-2"
                    }`}
                  >
                    <input type="radio" name="feedback-type" value={value} checked={on} onChange={set("type")} className="sr-only" />
                    <Icon name={t.icon} />
                    {t.label}
                  </label>
                );
              })}
            </div>
            <p className="text-xs leading-4 text-fg-3">{FEEDBACK_TYPES[values.type].hint}</p>
          </fieldset>

          <Input label="Subject" placeholder="In a few words" maxLength={LIMITS.subject[1]} value={values.subject} onChange={set("subject")} error={errors.subject} disabled={busy} autoComplete="off" />
          <TextArea
            label="Details"
            rows={5}
            max={LIMITS.message[1]}
            value={values.message}
            onChange={set("message")}
            error={errors.message}
            disabled={busy}
            placeholder={values.type === "bug" ? "What did you do, what happened, and what did you expect?" : "Tell us more…"}
          />

          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-[10px] border border-live/25 bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-live">
              <Icon name="alert" size="sm" className="mt-px" />
              {error}
            </p>
          )}
          {sent && (
            <p role="status" className="flex items-start gap-2 rounded-[10px] border border-primary/25 bg-primary-soft px-3 py-2.5 text-[13px] font-semibold text-primary-text">
              <Icon name="check" size="sm" className="mt-px" />
              Thank you! Your message reached the team. You can follow it on the right.
            </p>
          )}
          <Button type="submit" size="s" disabled={busy} aria-busy={busy} className="self-start">
            {busy ? <Icon name="loader" size="sm" className="animate-spin" /> : <Icon name="send" size="sm" />} Send
          </Button>
        </form>

        <div className="flex flex-col gap-3 rounded-[20px] border border-line bg-surface p-[22px]">
          <h3 className="text-lg font-extrabold leading-6 text-fg">Your messages</h3>
          {mine.status === "loading" ? (
            <p role="status" className="text-[13px] text-fg-2">Loading your messages…</p>
          ) : mine.status === "error" ? (
            <p role="alert" className="text-[13px] text-fg-2">
              Your messages aren’t available right now.{" "}
              <button type="button" onClick={mine.reload} className="cursor-pointer font-bold text-primary-text hover:underline">Try again</button>
            </p>
          ) : list.length === 0 ? (
            <p className="text-[13px] leading-[19px] text-fg-2">Nothing sent yet. What you send appears here with the team’s answer.</p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {list.map((f) => {
                const status = FEEDBACK_STATUS[f.status];
                const type = FEEDBACK_TYPES[f.type];
                return (
                  <li key={f.id}>
                    <details className="group rounded-[14px] border border-line px-4 py-3 open:border-accent-line">
                      <summary className="flex cursor-pointer list-none flex-col gap-1 [&::-webkit-details-marker]:hidden">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-fg-3"><Icon name={type.icon} size="sm" className="!size-3.5" />{type.label}</span>
                          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${status.className}`}>{status.label}</span>
                          {f.responses.length > 0 && <span className="text-[11px] font-bold text-success-ink">Answered</span>}
                          <span className="ml-auto text-xs text-fg-3">{day(f.createdAt)}</span>
                        </span>
                        <span className="text-sm font-bold leading-5 text-fg">{f.subject}</span>
                      </summary>
                      <p className="whitespace-pre-wrap break-words pt-2.5 text-[13px] leading-5 text-fg-2">{f.message}</p>
                      {f.responses.map((r) => (
                        <div key={`${r.createdAt}-${r.message.length}`} className="mt-2.5 rounded-[10px] bg-primary-soft px-3 py-2.5">
                          <p className="text-xs font-bold text-primary-text">TANAWAR team · {day(r.createdAt)}</p>
                          <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-5 text-fg">{r.message}</p>
                        </div>
                      ))}
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
