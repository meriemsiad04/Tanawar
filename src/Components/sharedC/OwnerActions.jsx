import Button from "../uiC/Button.jsx";
import Icon from "../uiC/Icon.jsx";

/** Edit / Delete buttons shown to the host of an upcoming or running session. Both receive `session`.
 *  `inline`: compact, content-sized buttons with a quiet Delete (for roomy pages); default fills the row (cards). */
export default function OwnerActions({ session, busy = false, inline = false, onEdit, onDelete }) {
  if (inline)
    return (
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onEdit(session)}
          aria-label={`Edit ${session.title}`}
          className="inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface-2 px-4 text-sm font-bold text-fg hover:bg-accent-soft disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30"
        >
          <Icon name="pencil" size="sm" className="!size-4" /> Edit
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDelete(session)}
          aria-label={`Delete ${session.title}`}
          className="inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-xl px-4 text-sm font-bold text-live hover:bg-danger-soft disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-live/30"
        >
          <Icon name="trash" size="sm" className="!size-4" /> Delete
        </button>
      </div>
    );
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
