import { useEffect, useId, useRef, useState } from "react";

/** Button + panel that closes on Escape, an outside click or when focus leaves it. */
export default function Disclosure({ trigger, triggerClassName, label, panelClassName, children, className = "" }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsideClick = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={`relative flex ${className}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button ref={buttonRef} type="button" aria-expanded={open} aria-controls={panelId} aria-label={label} onClick={() => setOpen((o) => !o)} className={triggerClassName}>
        {trigger(open)}
      </button>
      <div id={panelId} hidden={!open} className={`absolute top-full z-40 rounded-md border border-line bg-surface p-1.5 shadow-raised ${panelClassName}`}>
        {children}
      </div>
    </div>
  );
}
