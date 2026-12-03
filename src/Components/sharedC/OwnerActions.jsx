import Button from "../uiC/Button.jsx";
import Icon from "../uiC/Icon.jsx";

/** Edit / Delete buttons shown to the host of an upcoming or running session. Both receive `session`. */
export default function OwnerActions({ session, busy = false, onEdit, onDelete }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="s" className="flex-1" disabled={busy} onClick={() => onEdit(session)} aria-label={`Edit ${session.title}`}>
        <Icon name="pencil" size="sm" className="!size-4" /> Edit
      </Button>
      <Button variant="danger" size="s" className="flex-1" disabled={busy} onClick={() => onDelete(session)} aria-label={`Delete ${session.title}`}>
        <Icon name="trash" size="sm" className="!size-4" /> Delete
      </Button>
    </div>
  );
}
