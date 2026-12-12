import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../../../Components/uiC/Button.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import Select from "../../../Components/uiC/Select.jsx";
import TextArea from "../../../Components/uiC/TextArea.jsx";
import { useDialog } from "../../../hooks/useDialog.js";
import { FEEDBACK_STATUS, FEEDBACK_TYPES, getFeedback, replyToFeedback, setFeedbackStatus } from "../../../services/feedbackService.js";
import { adminErrorText, fmtDateTime } from "../students/format.js";

const STATUS_OPTIONS = Object.entries(FEEDBACK_STATUS).map(([value, s]) => ({ value, label: s.label }));
const REPLY_MAX = 2000;

/**
 * One feedback submission: who sent it, what they wrote, the replies so far, and (with `canRespond`) a reply form and the
 * status. The list shows what the server returned for each change; `onChanged` refreshes it.
 */
export default function FeedbackDialog({ id, canRespond, onClose, onChanged }) {
  const panelRef = useRef(null);
  const titleId = useId();
  const onKeyDown = useDialog(panelRef, () => !busy && onClose());
  const [item, setItem] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [reply, setReply] = useState("");
  const [replyError, setReplyError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    getFeedback(id).then((data) => active && setItem(data), (err) => active && setLoadError(err));
    return () => {
      active = false;
    };
  }, [id]);

  const apply = (data, message) => {
    setItem(data);
    onChanged(message);
  };

  const changeStatus = async (status) => {
    if (status === item.status) return;
    setBusy(true);
    setError("");
    try {
      apply(await setFeedbackStatus(id, status), `Marked as ${FEEDBACK_STATUS[status].label.toLowerCase()}.`);
    } catch (err) {
      setError(adminErrorText(err, "The status couldn't be changed."));
    }
    setBusy(false);
  };

  const send = async (e) => {
    e.preventDefault();
    if (!reply.trim()) return setReplyError("Write your reply first.");
    setBusy(true);
    setError("");
    setReplyError("");
    try {
      apply(await replyToFeedback(id, reply.trim()), "Your reply was sent to the student.");
      setReply("");
    } catch (err) {
      if (err?.details?.fields?.message) setReplyError(err.details.fields.message);
      else setError(adminErrorText(err, "The reply couldn't be sent. Please try again."));
    }
    setBusy(false);
  };

  const type = item && FEEDBACK_TYPES[item.type];
  const status = item && FEEDBACK_STATUS[item.status];

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" onKeyDown={onKeyDown}>
      <div aria-hidden="true" onClick={() => !busy && onClose()} className="animate-overlay-in fixed inset-0 bg-ink/60 backdrop-blur-md dark:bg-black/60" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="animate-dialog-in relative flex max-h-[92dvh] w-full max-w-[640px] flex-col gap-4 overflow-y-auto rounded-md border border-line bg-surface p-6 shadow-pop outline-none"
      >
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 cursor-pointer rounded p-1 text-fg-3 hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
          <Icon name="close" size="sm" />
        </button>

        {loadError ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-10 text-center text-sm text-fg-2">
            <Icon name="warning" size="lg" className="text-warn" />
            <p id={titleId}>{adminErrorText(loadError, "We couldn't load this feedback.")}</p>
            <Button size="s" variant="outline" onClick={onClose}>Close</Button>
          </div>
        ) : !item ? (
          <div role="status" aria-label="Loading" className="flex flex-col gap-3 py-2">
            <h2 id={titleId} className="sr-only">Loading feedback</h2>
            {[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded bg-surface-2 motion-reduce:animate-none" />)}
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2 pr-8">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-bold text-accent-ink"><Icon name={type.icon} size="sm" className="!size-3.5" />{type.label}</span>
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${status.className}`}><Icon name={status.icon} size="sm" className="!size-3.5" />{status.label}</span>
              </div>
              <h2 id={titleId} className="text-xl font-extrabold leading-7 text-fg">{item.subject}</h2>
              <p className="text-[13px] leading-5 text-fg-2">
                <a href={`/admin/users?student=${encodeURIComponent(item.author.id)}`} className="font-bold text-primary-text hover:underline">{item.author.name}</a>
                {" · "}{item.author.matricule}
                {item.author.faculty && ` · ${item.author.faculty}`}{item.author.level && ` · ${item.author.level}`}
                {" · "}{fmtDateTime(item.createdAt)}
              </p>
            </div>

            <p className="whitespace-pre-wrap break-words rounded-md border border-line bg-surface-2/50 p-4 text-sm leading-6 text-fg">{item.message}</p>

            <section aria-label="Replies" className="flex flex-col gap-3">
              <h3 className="text-[13px] font-extrabold uppercase tracking-[0.1em] text-fg-3">Replies ({item.responses.length})</h3>
              {item.responses.length === 0 ? (
                <p className="text-sm text-fg-3">No reply yet. The student sees your reply in their feedback list.</p>
              ) : (
                <ol className="flex flex-col gap-3">
                  {item.responses.map((r) => (
                    <li key={r.id} className="rounded-md border border-primary/20 bg-primary-soft/50 p-3.5">
                      <p className="text-xs font-bold text-primary-text">{r.authorName} · {fmtDateTime(r.createdAt)}</p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-fg">{r.message}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {canRespond ? (
              <form onSubmit={send} noValidate className="flex flex-col gap-3 border-t border-line pt-4">
                <TextArea label="Your reply" rows={3} max={REPLY_MAX} value={reply} onChange={(e) => { setReply(e.target.value); setReplyError(""); }} error={replyError} disabled={busy} placeholder="Write to the student. They'll see it with their feedback." />
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="w-full sm:w-52">
                    <Select label="Status" value={item.status} onChange={(e) => changeStatus(e.target.value)} options={STATUS_OPTIONS} disabled={busy} />
                  </div>
                  <Button type="submit" size="s" disabled={busy} aria-busy={busy}>
                    {busy ? <Icon name="loader" size="sm" className="animate-spin" /> : <Icon name="send" size="sm" />} Send reply
                  </Button>
                </div>
              </form>
            ) : (
              <p className="border-t border-line pt-4 text-[13px] text-fg-3">You can read feedback but not reply to it. Ask the super admin for the “Respond to feedback” permission.</p>
            )}

            {error && (
              <p role="alert" className="flex items-start gap-2 rounded border border-live/25 bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-live">
                <Icon name="alert" size="sm" className="mt-px" />
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
