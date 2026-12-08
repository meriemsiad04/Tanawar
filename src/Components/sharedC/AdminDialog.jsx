import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import Icon from "../uiC/Icon.jsx";
import { useDialog } from "../../hooks/useDialog.js";

/**
 * Modal shell for admin forms and details (create an announcement, read a feedback…). Mount it only while it is open.
 * Escape / backdrop / ✕ call `onClose` (blocked while `busy`). `footer` sits under the scrollable body.
 */
export default function AdminDialog({ title, subtitle, onClose, busy = false, footer, width = "max-w-[640px]", children }) {
  const titleId = useId();
  const panelRef = useRef(null);
  const close = () => {
    if (!busy) onClose?.();
  };
  const onKeyDown = useDialog(panelRef, close);

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4" onKeyDown={onKeyDown}>
      <div aria-hidden="true" onClick={close} className="animate-overlay-in fixed inset-0 bg-ink/60 backdrop-blur-md dark:bg-black/60" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`animate-dialog-in relative flex max-h-[calc(100vh-2rem)] w-full ${width} flex-col overflow-hidden rounded-[24px] border border-line bg-surface shadow-pop outline-none`}
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id={titleId} className="text-lg font-extrabold leading-7 text-fg">
              {title}
            </h2>
            {subtitle && <p className="text-[13px] leading-[18px] text-fg-2">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={close}
            disabled={busy}
            aria-label="Close"
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-fg-2 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 disabled:cursor-not-allowed"
          >
            <Icon name="close" size="sm" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2.5 border-t border-line px-5 py-3.5 sm:px-6">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
