import { useCallback, useState } from "react";
import { cancelJoinRequest, classroomPath, deleteSession, joinSession, leaveSession, requestToJoin, updateSession } from "../services/sessionsService.js";

/**
 * Join / request / cancel request / leave / enter for session cards, shared by every page that lists sessions.
 * Changes are applied on top of the loaded list with `apply(list)` (the API stays the source of truth on reload).
 * Leaving asks first: `askLeave(session)` sets `leaving`, then `confirmLeave()` / `cancelLeave()`.
 * Host actions: `askEdit(session)` / `askDelete(session)`; render <OwnerSessionDialogs {...actions.owner} /> for them.
 * `onDeleted` runs after a successful delete.
 */
export function useSessionActions({ onDeleted } = {}) {
  const [overrides, setOverrides] = useState({}); // session id → { myStatus, joined }
  const [busyId, setBusyId] = useState(null);
  const [leaving, setLeaving] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [removed, setRemoved] = useState([]); // ids deleted by their host
  const [notice, setNotice] = useState("");

  const apply = useCallback(
    (list) => list.filter((s) => !removed.includes(s.id)).map((s) => (overrides[s.id] ? { ...s, ...overrides[s.id] } : s)),
    [overrides, removed]
  );

  const run = async (session, action, patch, failMessage) => {
    setError("");
    setBusyId(session.id);
    try {
      await action(session.id);
      setOverrides((o) => ({ ...o, [session.id]: { ...o[session.id], ...patch } }));
      return true;
    } catch {
      setError(failMessage);
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const join = (s) => run(s, joinSession, { myStatus: "joined", joined: s.joined + 1 }, "Couldn’t join the session. Please try again.");
  const request = (s) => run(s, requestToJoin, { myStatus: "pending" }, "Couldn’t send your join request. Please try again.");
  const cancelRequest = (s) => run(s, cancelJoinRequest, { myStatus: "none" }, "Couldn’t cancel your request. Please try again.");
  /** Card main action: public sessions are joined instantly, private ones need the host's approval. */
  const onAction = (s) => (s.visibility === "private" ? request(s) : join(s));
  const confirmLeave = async () => {
    const s = leaving;
    await run(s, leaveSession, { myStatus: "none", joined: Math.max(0, s.joined - 1) }, "Couldn’t leave the session. Please try again.");
    setLeaving(null);
  };
  const enter = ({ id }) => window.location.assign(classroomPath(id));

  // A failure is thrown to the edit form, which shows it and stays open.
  const save = async (changes) => {
    const updated = await updateSession(editing, changes);
    setOverrides((o) => ({ ...o, [editing.id]: { ...o[editing.id], ...updated } }));
    setNotice(
      updated.status === "pending" && editing.status === "approved"
        ? `“${updated.title}” was sent back for approval. It will be published again once an admin approves it.`
        : `“${updated.title}” was updated.`
    );
    setEditing(null);
  };
  const confirmDelete = async () => {
    const s = deleting;
    setError("");
    setNotice("");
    setBusyId(s.id);
    try {
      await deleteSession(s.id);
      setRemoved((ids) => [...ids, s.id]);
      setNotice(`“${s.title}” was deleted.`);
      onDeleted?.(s);
    } catch {
      setError("Couldn’t delete the session. Please try again.");
    } finally {
      setBusyId(null);
      setDeleting(null);
    }
  };
  const owner = {
    editing,
    onSave: save,
    onCloseEdit: () => setEditing(null),
    deleting,
    deleteBusy: busyId !== null && busyId === deleting?.id,
    onConfirmDelete: confirmDelete,
    onCancelDelete: () => setDeleting(null),
  };

  return {
    apply, busyId, error, notice, onAction, cancelRequest, enter, leaving, askLeave: setLeaving, cancelLeave: () => setLeaving(null), confirmLeave,
    askEdit: setEditing, askDelete: setDeleting, owner,
  };
}
