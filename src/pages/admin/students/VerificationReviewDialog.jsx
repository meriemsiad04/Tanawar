import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../../../Components/uiC/Button.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import Avatar from "../../../Components/uiC/Avatar.jsx";
import VerificationStatusBadge from "../../../Components/sharedC/VerificationStatusBadge.jsx";
import { useDialog } from "../../../hooks/useDialog.js";
import { getStudentDetail } from "../../../services/adminStudentsService.js";
import {
  REJECTION_PRESETS,
  REJECTION_REASON_MIN,
  approveRegistration,
  documentTypeLabel,
  getRegistrationDocument,
  rejectRegistration,
} from "../../../services/verificationService.js";
import PreviewSummary from "./PreviewSummary.jsx";
import { adminErrorText, fmtDateTime, initialsOf } from "./format.js";

const SAFE_PREVIEW_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

const EMAIL_NOTES = {
  sent: (to) => `An email with your reason was sent to ${to}.`,
  queued: (to) => `The email to ${to} is still being sent.`,
  failed: (to) => `The email to ${to} couldn't be sent, so tell the student another way.`,
  not_configured: () => "No email was sent: the server has no mail account yet (SMTP_URL is empty).",
};

/**
 * Admin: check the document a student sent, then verify them or reject with a reason (the server e-mails it).
 * Previous / Next walk through the current tab's page.
 */
export default function VerificationReviewDialog({ id, preview, position, onPrev, onNext, onClose, onDecided, onOpenProfile }) {
  const panelRef = useRef(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState({ id: null, student: null, error: null });
  const onKeyDown = useDialog(panelRef, () => !busy && onClose());

  useEffect(() => {
    let active = true;
    getStudentDetail(id).then(
      (student) => active && setState({ id, student, error: null }),
      (error) => active && setState({ id, student: null, error })
    );
    return () => {
      active = false;
    };
  }, [id, tick]);

  // Only this student's data: while Previous / Next loads, the old one isn't shown under the new id.
  const student = state.id === id ? state.student : null;
  const error = state.id === id ? state.error : null;
  const quick = student ?? (preview?.id === id ? preview : null);

  // ←/→ move between students (not while typing a reason or choosing its kind).
  const onKey = (e) => {
    onKeyDown(e);
    if (busy || e.target.closest("textarea, input")) return;
    if (e.key === "ArrowLeft" && onPrev) onPrev();
    if (e.key === "ArrowRight" && onNext) onNext();
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center p-0 sm:items-center sm:p-4" onKeyDown={onKey}>
      <div aria-hidden="true" onClick={() => !busy && onClose()} className="animate-overlay-in fixed inset-0 bg-ink/60 backdrop-blur-md dark:bg-black/60" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="animate-dialog-in relative flex max-h-[100dvh] w-full max-w-[1080px] flex-col overflow-hidden border border-line bg-surface shadow-pop outline-none sm:max-h-[92vh] sm:rounded-md"
      >
        <header className="flex items-center gap-3 border-b border-line px-5 py-4 sm:px-6">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-lg font-extrabold leading-6 text-fg">
            {quick ? `Documents of ${quick.fullName}` : "Verification"}
          </h2>
          {position && (
            <span className="rounded-full border border-line px-3 py-1 text-[13px] font-semibold text-fg-2" aria-label={`Student ${position.index} of ${position.total}`}>
              {position.index} / {position.total}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-surface-2 text-fg-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
          >
            <Icon name="close" size="sm" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? (
            <div role="alert" className="flex flex-col items-center gap-3 px-6 py-16 text-center text-sm text-fg-2">
              <p>{adminErrorText(error, "We couldn't load this student.")}</p>
              <Button size="s" variant="outline" onClick={() => setTick((t) => t + 1)}>Try again</Button>
            </div>
          ) : !student ? (
            quick ? <PreviewSummary student={quick} label="Loading the document…" /> : <p role="status" className="px-6 py-16 text-center text-sm text-fg-2">Loading…</p>
          ) : (
            <Review key={student.id} student={student} busy={busy} setBusy={setBusy} onDecided={onDecided} onOpenProfile={onOpenProfile} />
          )}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-line px-5 py-3.5 sm:px-6">
          <Button size="s" variant="outline" disabled={!onPrev || busy} onClick={onPrev}>
            <Icon name="chevronLeft" size="sm" /> Previous
          </Button>
          <Button size="s" variant="outline" disabled={!onNext || busy} onClick={onNext}>
            Next <Icon name="chevronRight" size="sm" />
          </Button>
        </footer>
      </div>
    </div>,
    document.body
  );
}

function Review({ student, busy, setBusy, onDecided, onOpenProfile }) {
  const [selected, setSelected] = useState(student.registrationId);
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState("");
  const submission = student.submissions.find((s) => s.id === selected) ?? null;
  // Only the latest attempt can be decided; earlier ones are history.
  const decidable = student.verificationStatus === "pending" && selected === student.registrationId;

  const decide = async (fn, message) => {
    setBusy(true);
    setError("");
    try {
      const result = await fn();
      setBusy(false);
      onDecided(message(result));
    } catch (err) {
      setError(adminErrorText(err, "That didn't work. Please try again."));
      setBusy(false);
    }
  };

  const verify = () => decide(() => approveRegistration(student.registrationId), () => `${student.fullName} is verified and can now use TANAWAR.`);
  const reject = (reason) =>
    decide(
      () => rejectRegistration(student.registrationId, reason),
      (result) => `${student.fullName}'s account was rejected. ${EMAIL_NOTES[result?.emailStatus]?.(student.email) ?? ""}`
    );

  return (
    <div className="grid grid-cols-1 gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <DocumentPreview key={selected ?? "none"} submission={submission} name={student.fullName}>
          {decidable && !rejecting && (
            <>
              <Button size="s" className="!border-success !bg-success hover:!bg-success-ink" disabled={busy} aria-busy={busy} onClick={verify}>
                <Icon name={busy ? "loader" : "verified"} size="sm" className={busy ? "animate-spin" : ""} /> Verify
              </Button>
              <Button size="s" variant="outline" className="!border-live/40 !bg-surface !text-live hover:!bg-danger-soft" disabled={busy} onClick={() => setRejecting(true)}>
                <Icon name="circleX" size="sm" /> Reject…
              </Button>
            </>
          )}
        </DocumentPreview>

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded border border-live/25 bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-live">
            <Icon name="alert" size="sm" className="mt-px" />
            {error}
          </p>
        )}

        {decidable && rejecting && <RejectForm email={student.email} busy={busy} onCancel={() => setRejecting(false)} onSubmit={reject} />}

        {submission?.rejectionReason && (
          <div className="flex flex-col gap-1 rounded-md border border-line p-4 text-[13px]">
            <span className="font-bold text-fg">Reason sent to the student</span>
            <span className="break-words text-fg-2">{submission.rejectionReason}</span>
            <span className="text-xs text-fg-3">
              {fmtDateTime(submission.reviewedAt)}
              {submission.reviewedBy ? ` · ${submission.reviewedBy}` : ""}
            </span>
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-md border border-line p-4">
          <div className="flex items-center gap-3">
            <Avatar initials={initialsOf(student.fullName)} src={student.avatarUrl} size={48} className="bg-accent-soft !text-accent-ink" />
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-bold text-fg">{student.fullName}</span>
              <span className="truncate text-[13px] text-fg-2">{student.email}</span>
            </div>
          </div>
          <dl className="flex flex-col gap-1.5 text-[13px]">
            <Row label="Matricule" value={<span className="font-mono">{student.matricule}</span>} />
            <Row label="Signed up with" value={student.authProvider === "google" ? "Google" : "Email"} />
            <Row label="Department" value={student.department} />
            <Row label="Level" value={student.level} />
          </dl>
          <button type="button" onClick={onOpenProfile} disabled={busy} className="w-fit cursor-pointer text-[13px] font-bold text-primary-text hover:underline disabled:opacity-50">
            Open full profile
          </button>
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-[13px] font-bold uppercase tracking-[0.12em] text-fg-3">Documents</h3>
          {student.submissions.length === 0 ? (
            <p className="text-[13px] text-fg-2">This student hasn't sent a document.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {student.submissions.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-pressed={s.id === selected}
                    disabled={busy}
                    onClick={() => {
                      setSelected(s.id);
                      setRejecting(false);
                    }}
                    className={`flex w-full cursor-pointer items-center gap-3 rounded-md border p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                      s.id === selected ? "border-primary bg-primary-soft/40" : "border-line hover:bg-surface-2/60"
                    }`}
                  >
                    <Icon name={s.documentType === "student_card" ? "idCard" : "file"} className="text-fg-3" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px] font-bold text-fg">{documentTypeLabel(s.documentType)}</span>
                      <span className="truncate text-xs text-fg-3">{fmtDateTime(s.submittedAt)}</span>
                    </span>
                    <VerificationStatusBadge status={statusOf(s)} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** The submitted file, fetched with the admin's token (there is no public link). `children` are the decision buttons. */
function DocumentPreview({ submission, name, children }) {
  const [doc, setDoc] = useState({ url: null, type: "", error: null, loading: Boolean(submission) });
  const id = submission?.id;

  useEffect(() => {
    if (!id) return;
    let active = true;
    let url = null;
    getRegistrationDocument(id).then(
      (blob) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setDoc({ url, type: blob.type, error: null, loading: false });
      },
      (error) => active && setDoc({ url: null, type: "", error, loading: false })
    );
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  // Blob URLs run with this app's origin: only ever render the allowed document types (never HTML / SVG).
  const previewable = SAFE_PREVIEW_TYPES.includes(doc.type);
  const message = !submission
    ? "No verification document on file."
    : doc.loading
      ? "Loading document…"
      : doc.error
        ? adminErrorText(doc.error, "The document couldn't be loaded.")
        : !previewable
          ? `This file type (${doc.type || "unknown"}) can't be previewed safely.`
          : null;

  return (
    <>
      <div className="flex h-[48vh] min-h-64 items-center justify-center overflow-hidden rounded-md border border-line bg-surface-2/60">
        {message ? (
          <p role="status" className="px-4 text-center text-sm text-fg-2">{message}</p>
        ) : doc.type === "application/pdf" ? (
          <iframe src={doc.url} title={`Document of ${name}`} className="size-full" />
        ) : (
          <img src={doc.url} alt={`${documentTypeLabel(submission.documentType)} of ${name}`} className="size-full object-contain" />
        )}
      </div>

      {submission && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-sm font-bold text-fg">{documentTypeLabel(submission.documentType)}</span>
          <VerificationStatusBadge status={submission.status} />
          {doc.url && previewable && (
            <a href={doc.url} target="_blank" rel="noreferrer" className="inline-flex h-[38px] items-center gap-2 rounded-[10px] border border-line-strong px-3.5 text-sm font-bold text-fg hover:bg-surface-2">
              <Icon name="eye" size="sm" /> View
            </a>
          )}
          {children}
        </div>
      )}
    </>
  );
}

function RejectForm({ email, busy, onCancel, onSubmit }) {
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const reasonOk = reason.trim().length >= REJECTION_REASON_MIN;

  return (
    <form
      // Scrolls into view when it opens: it sits below the document.
      ref={(node) => node?.scrollIntoView({ block: "nearest" })}
      onSubmit={(e) => {
        e.preventDefault();
        if (reasonOk && !busy) onSubmit(reason);
      }}
      className="flex flex-col gap-3 rounded-md border border-live/30 p-4"
    >
      <label htmlFor={reasonId} className="text-[13px] font-bold text-fg">
        Reason for the student
      </label>
      <div className="flex flex-wrap gap-1.5">
        {REJECTION_PRESETS.map((p) => (
          <button key={p} type="button" onClick={() => setReason(p)} className="cursor-pointer rounded-full border border-line-strong px-2.5 py-1 text-left text-xs text-fg-2 hover:border-primary hover:text-fg">
            {p.split(".")[0]}
          </button>
        ))}
      </div>
      <textarea
        id={reasonId}
        rows={3}
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Explain what's wrong and what to send instead."
        className="w-full resize-none rounded border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none placeholder:text-fg-3 focus:border-primary focus:ring-4 focus:ring-primary/15"
      />
      <p className="text-xs text-fg-3">
        {reasonOk ? `${email} receives an email saying the account was rejected, with this reason.` : `At least ${REJECTION_REASON_MIN} characters.`}
      </p>
      <div className="flex justify-end gap-2">
        <Button size="s" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="s" variant="danger" disabled={busy || !reasonOk} aria-busy={busy}>
          {busy && <Icon name="loader" size="sm" className="animate-spin" />} Reject and send email
        </Button>
      </div>
    </form>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-fg-3">{label}</dt>
      <dd className="min-w-0 break-words text-right font-semibold text-fg">{value || "—"}</dd>
    </div>
  );
}
