import { useMemo, useState } from "react";
import Avatar from "../uiC/Avatar.jsx";
import Icon from "../uiC/Icon.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { useAsync } from "../../hooks/useAsync.js";
import { listParticipants, removeParticipant } from "../../services/sessionsService.js";
import { dateLocale } from "../../i18n/translate.js";

const initialsOf = (n = "") => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
const joinedLabel = (iso) =>
  new Date(iso).toLocaleString(dateLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Classroom, host only: the students in the session, with Remove (asks first).
 * `canRemove`: false once the session is over or cancelled (the API refuses it then).
 * `onRemoved(student)` lets the page update its seat count.
 */
export default function SessionParticipants({ sessionId, canRemove = true, onRemoved }) {
  const { status, data, reload } = useAsync(useMemo(() => () => listParticipants(sessionId), [sessionId]));
  const [removed, setRemoved] = useState([]); // student ids removed on this page
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const people = (data ?? []).filter((p) => !removed.includes(p.id));

  async function confirmRemove() {
    setBusy(true);
    setError("");
    try {
      await removeParticipant(sessionId, removing.id);
      setRemoved((ids) => [...ids, removing.id]);
      onRemoved?.(removing);
    } catch (err) {
      setError(err?.message || "Couldn’t remove the student. Please try again.");
    }
    setBusy(false);
    setRemoving(null);
  }

  return (
    <section className="flex flex-col gap-3 rounded-[20px] border border-line bg-surface p-[22px]">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold leading-6 text-fg">Participants</h2>
        {status === "ready" && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1.5 text-[13px] font-bold text-fg">
            <Icon name="users" size="sm" className="text-primary-text" /> {people.length}
          </span>
        )}
      </div>
      {error && <p role="alert" className="text-[13px] font-bold text-live">{error}</p>}
      {status === "loading" ? (
        <p className="text-[13px] leading-[19px] text-fg-2">Loading the participants…</p>
      ) : status === "error" ? (
        <p className="text-[13px] leading-[19px] text-fg-2">
          The participants aren’t available right now.{" "}
          <button type="button" onClick={reload} className="cursor-pointer font-bold text-primary-text underline">
            Try again
          </button>
        </p>
      ) : people.length ? (
        <ul className="flex flex-col gap-2">
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3.5 py-2.5">
              <Avatar initials={initialsOf(p.name)} size={36} className="bg-primary" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="truncate text-sm font-bold leading-5 text-fg">
                  {p.name}
                  {p.level ? ` · ${p.level}` : ""}
                </p>
                <p className="truncate text-[13px] leading-[19px] text-fg-2">
                  {p.major ? `${p.major} · ` : ""}Joined {joinedLabel(p.joinedAt)}
                </p>
              </div>
              {canRemove && (
                <button
                  type="button"
                  onClick={() => setRemoving(p)}
                  aria-label={`Remove ${p.name}`}
                  className="inline-flex h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[10px] px-3 text-sm font-bold text-fg-2 hover:bg-danger-soft hover:text-live focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-live/30"
                >
                  <Icon name="trash" size="sm" /> Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] leading-[19px] text-fg-2">No one has joined yet. Students who join will appear here.</p>
      )}
      {removing && (
        <ConfirmDialog
          title="Remove this student?"
          message={`${removing.name} will lose their seat in this session.`}
          confirmLabel="Remove student"
          busy={busy}
          onConfirm={confirmRemove}
          onCancel={() => setRemoving(null)}
        />
      )}
    </section>
  );
}
