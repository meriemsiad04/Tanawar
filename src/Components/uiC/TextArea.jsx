import { useId } from "react";
import { Counter, FieldError, Req } from "./Select.jsx";
import { fieldShell } from "./fieldShell.js";

/**
 * Labelled multi-line field in the same shell as Input / Select. `max` shows a live counter and limits the text.
 * Props: label, value, onChange(event), max, rows, error, required, hint (small text under the label), disabled, placeholder.
 */
export default function TextArea({ label, value, onChange, max, rows = 4, error, required, hint, disabled, placeholder, className = "" }) {
  const id = useId();
  return (
    <div className={`flex flex-col ${className}`}>
      <label htmlFor={id} className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px] font-bold leading-[18px] text-fg">
        <span>
          {label}
          {required && <Req />}
        </span>
        {max ? <Counter value={value} max={max} /> : null}
      </label>
      {hint && <p className="-mt-1 mb-1.5 text-xs leading-4 text-fg-3">{hint}</p>}
      <div className={`${fieldShell(error)} py-2.5`}>
        <textarea
          id={id}
          rows={rows}
          value={value}
          onChange={onChange}
          maxLength={max}
          disabled={disabled}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="min-w-0 flex-1 resize-y bg-transparent text-sm leading-5 text-fg outline-none placeholder:text-fg-3 disabled:cursor-not-allowed disabled:opacity-60"
        />
      </div>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}
