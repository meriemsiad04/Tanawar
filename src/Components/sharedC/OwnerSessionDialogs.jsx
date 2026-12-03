import ConfirmDialog from "./ConfirmDialog.jsx";
import CreateSessionModal from "./CreateSessionModal.jsx";

const initialsOf = (n = "") => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

/** The host's edit form and delete confirmation (see useSessionActions `owner`). `user` defaults to the session host. */
export default function OwnerSessionDialogs({ user, editing, onSave, onCloseEdit, deleting, deleteBusy = false, onConfirmDelete, onCancelDelete }) {
  const name = editing?.host?.name;
  const joined = deleting?.joined ?? 0;
  return (
    <>
      {editing && (
        <CreateSessionModal
          key={editing.id}
          session={editing}
          user={user ?? { fullName: name, initials: initialsOf(name) }}
          onSave={onSave}
          onClose={onCloseEdit}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this session?"
          message={`“${deleting.title}” will be cancelled and removed from your sessions.${
            joined ? ` ${joined} student${joined === 1 ? "" : "s"} joined it and will lose their place.` : ""
          } This can’t be undone.`}
          confirmLabel="Delete session"
          cancelLabel="Keep session"
          busy={deleteBusy}
          onConfirm={onConfirmDelete}
          onCancel={onCancelDelete}
        />
      )}
    </>
  );
}
