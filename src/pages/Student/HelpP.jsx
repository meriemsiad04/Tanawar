import { useCallback, useEffect, useState } from "react";
import Icon from "../../Components/uiC/Icon.jsx";
<<<<<<< HEAD
import { usePlatformStatus } from "../../hooks/usePlatformStatus.js";
import { FEEDBACK_STATUSES, FEEDBACK_TYPES, labelOf, myFeedback, sendFeedback } from "../../services/communicationService.js";
=======
import FeedbackSection from "./FeedbackSection.jsx";
>>>>>>> d4dd051 (language switcher fixes)

// Frequently asked questions about how TANAWAR works (placeholder copy until the help content is written).
const FAQ = [
  {
    q: "What’s the difference between a public and a private session?",
    a: "Anyone can join a public session instantly while seats are left. For a private session you send a request, and the host approves or declines it from Bookings → Requests to approve.",
  },
  {
    q: "How do I host a session?",
    a: "Use Create session on the dashboard or the Sessions page. Instant sessions start right away; scheduled ones appear in the list for other students to join.",
  },
  {
    q: "Where do I find the sessions I joined?",
    a: "In Bookings → My bookings. Sessions you joined show Enter classroom; requests still waiting for the host show Pending.",
  },
  {
    q: "Can I leave a session after joining?",
    a: "Yes. Choose Leave on the session card or in Bookings. Your seat is freed for someone else, and you can join again later if seats remain.",
  },
  {
    q: "How are recommendations picked?",
    a: "For you ranks sessions by your modules, your level, sessions hosted by your friends and whether seats are left. Add your strong modules in your profile to improve them.",
  },
  {
    q: "How does rating a tutor work?",
    a: "Open a student’s profile and pick 1 to 5 stars under Rating. You can change your rating at any time; only the average is shown to others.",
  },
];

/** Help: FAQ (native disclosure, keyboard friendly), a message form to the TANAWAR team and the student's past messages. */
export default function HelpP() {
  const { supportEmail } = usePlatformStatus();
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <h1 className="font-serif text-[30px] font-bold leading-[38px] tracking-[-0.005em] text-fg">Help</h1>
        <p className="text-[15px] leading-[23px] text-fg-2">Answers to common questions about sessions, bookings and your profile.</p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <ul className="flex flex-col gap-2.5">
          {FAQ.map(({ q, a }) => (
            <li key={q}>
              <details className="group rounded-[18px] border border-line bg-surface px-5 py-4 open:border-accent-line">
                <summary className="flex cursor-pointer list-none items-center gap-3 text-[15px] font-bold leading-5 text-fg [&::-webkit-details-marker]:hidden">
                  <span className="flex-1">{q}</span>
                  <Icon name="chevronDown" size="sm" className="text-fg-3 transition-transform group-open:rotate-180" />
                </summary>
                <p className="pt-2.5 text-sm leading-6 text-fg-2">{a}</p>
              </details>
            </li>
          ))}
        </ul>

<<<<<<< HEAD
        <aside className="flex flex-col gap-4">
          <ContactCard supportEmail={supportEmail} />
=======
        <aside className="flex flex-col gap-3 rounded-[20px] bg-ink p-6 text-white">
          <span className="flex size-11 items-center justify-center rounded-xl bg-white/10">
            <Icon name="help" />
          </span>
          <h2 className="text-lg font-extrabold leading-6">Still stuck?</h2>
          <p className="text-[13px] leading-[19px] text-on-dark-2">
            Tell us what went wrong and the TANAWAR team will get back to you.
          </p>
          <a
            href="#feedback"
            className="mt-1 inline-flex h-[38px] items-center justify-center rounded-[10px] bg-highlight px-4 text-sm font-bold text-ink hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-highlight/50"
          >
            Send us feedback
          </a>
>>>>>>> d4dd051 (language switcher fixes)
        </aside>
      </div>

      <FeedbackSection />
    </>
  );
}

const EMPTY = { type: "feedback", subject: "", message: "" };
const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/**
 * "Still stuck?": sends feedback, a suggestion or a bug report to the team (POST /feedback, read in Admin >
 * Announcements & Feedback), lists what the student sent with the team's replies, and shows the support e-mail
 * set in Admin > Settings.
 */
function ContactCard({ supportEmail }) {
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [state, setState] = useState("idle"); // idle | sending | sent
  const [formError, setFormError] = useState("");
  const [mine, setMine] = useState(null); // null = loading or unavailable

  const load = useCallback(() => myFeedback().then(setMine, () => setMine(null)), []);
  useEffect(() => {
    load();
  }, [load]);

  const set = (field) => (e) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
    setErrors((x) => ({ ...x, [field]: undefined }));
    if (state === "sent") setState("idle");
  };

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    if (values.subject.trim().length < 3) next.subject = "Use at least 3 characters.";
    if (values.message.trim().length < 10) next.message = "Tell us a bit more (10 characters at least).";
    setErrors(next);
    if (Object.keys(next).length) return;
    setState("sending");
    setFormError("");
    try {
      await sendFeedback({ type: values.type, subject: values.subject.trim(), message: values.message.trim() });
      setValues(EMPTY);
      setState("sent");
      load();
    } catch (err) {
      if (err?.details?.fields) setErrors(err.details.fields);
      setFormError(
        err?.code === "NOT_CONFIGURED"
          ? "Messages need the server (VITE_API_URL is not set in this build)."
          : err?.details?.fields
            ? ""
            : err?.message || "We couldn't send your message. Please try again.",
      );
      setState("idle");
    }
  };

  return (
    <>
      <form noValidate onSubmit={submit} className="flex flex-col gap-3 rounded-[20px] bg-ink p-6 text-white">
        <span className="flex size-11 items-center justify-center rounded-xl bg-white/10">
          <Icon name="help" />
        </span>
        <h2 className="text-lg font-extrabold leading-6">Still stuck?</h2>
        <p className="text-[13px] leading-[19px] text-on-dark-2">Tell us what went wrong or what you'd like to see. The TANAWAR team answers here.</p>

        <div role="radiogroup" aria-label="What are you sending?" className="flex flex-wrap gap-1.5">
          {FEEDBACK_TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={values.type === t.value}
              onClick={() => setValues((v) => ({ ...v, type: t.value }))}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-highlight/40 ${
                values.type === t.value ? "border-highlight bg-highlight text-ink" : "border-white/25 text-white hover:border-white/50"
              }`}
            >
              <Icon name={t.icon} size="sm" className="!size-3.5" />
              {t.label}
            </button>
          ))}
        </div>

        <label className="flex flex-col gap-1.5 text-[13px] font-bold">
          Subject
          <input
            value={values.subject}
            onChange={set("subject")}
            maxLength={120}
            placeholder="e.g. I can't join a session"
            className="h-10 rounded-[10px] border border-white/20 bg-white/5 px-3 text-sm font-normal text-white outline-none placeholder:text-white/40 focus:border-highlight"
          />
          {errors.subject && <span className="text-xs font-semibold text-highlight">{errors.subject}</span>}
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-bold">
          Message
          <textarea
            value={values.message}
            onChange={set("message")}
            rows={4}
            maxLength={2000}
            placeholder="What happened, and what did you expect?"
            className="resize-y rounded-[10px] border border-white/20 bg-white/5 p-3 text-sm font-normal text-white outline-none placeholder:text-white/40 focus:border-highlight"
          />
          {errors.message && <span className="text-xs font-semibold text-highlight">{errors.message}</span>}
        </label>

        {formError && <p role="alert" className="text-[13px] font-semibold text-highlight">{formError}</p>}
        {state === "sent" && <p role="status" className="text-[13px] font-semibold text-highlight">Sent. We'll reply here.</p>}

        <button
          type="submit"
          disabled={state === "sending"}
          className="mt-1 inline-flex h-[38px] cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-highlight px-4 text-sm font-bold text-ink hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-highlight/50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Icon name="send" size="sm" />
          {state === "sending" ? "Sending…" : "Send to the team"}
        </button>
        {supportEmail && (
          <p className="text-center text-xs text-on-dark-2">
            Or write to{" "}
            <a href={`mailto:${supportEmail}`} className="font-bold text-white underline-offset-2 hover:underline">
              {supportEmail}
            </a>
          </p>
        )}
      </form>

      {mine?.length > 0 && (
        <section className="flex flex-col gap-2.5 rounded-[20px] border border-line bg-surface p-5">
          <h2 className="text-[15px] font-extrabold text-fg">Your messages</h2>
          <ul className="flex flex-col gap-2.5">
            {mine.map((f) => (
              <li key={f.id}>
                <details className="group rounded-[14px] border border-line px-3.5 py-3">
                  <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1 truncate text-sm font-bold text-fg">{f.subject}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${FEEDBACK_STATUSES[f.status]?.tone ?? ""}`}>
                      {FEEDBACK_STATUSES[f.status]?.label ?? f.status}
                    </span>
                  </summary>
                  <p className="pt-2 text-xs text-fg-3">
                    {labelOf(FEEDBACK_TYPES, f.type)} · {fmtDate(f.createdAt)}
                  </p>
                  <p className="whitespace-pre-line pt-1.5 text-[13px] leading-5 text-fg-2">{f.message}</p>
                  {f.responses.map((r, i) => (
                    <div key={i} className="mt-2.5 rounded-[10px] bg-primary-soft px-3 py-2">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-primary-text">TANAWAR team · {fmtDate(r.createdAt)}</p>
                      <p className="whitespace-pre-line pt-1 text-[13px] leading-5 text-fg">{r.message}</p>
                    </div>
                  ))}
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
