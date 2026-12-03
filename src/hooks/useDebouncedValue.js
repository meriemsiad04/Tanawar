import { useEffect, useState } from "react";

/**
 * useDebouncedValue: returns `value` only after it has stopped changing for `delay` ms.
 *
 *   const [text, setText] = useState("");
 *   const debouncedText = useDebouncedValue(text, 300);
 *   // `text` updates on every keystroke, `debouncedText` once the user pauses.
 *
 * Each change restarts the timer, and the timer is cleared when the component
 * unmounts, so no update happens on a screen that is gone.
 */
export function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
}

export default useDebouncedValue;
