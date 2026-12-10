import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../hooks/useI18n.js";
import { isLangForced } from "../../i18n/translate.js";
import { settingsStore } from "../../services/settingsService.js";
import Icon from "../uiC/Icon.jsx";

// Each language is shown in its own name, so anyone can find theirs whatever language the page is in.
const LANGS = [
  { code: "en", name: "English" },
  { code: "fr", name: "Français" },
  { code: "ar", name: "العربية" },
];

/**
 * Language menu: the pill opens a short list (English / Français / العربية) and the student picks one.
 * Signed-in students also keep the choice on their account (Settings → Preferences → Language),
 * so it follows them to every device. Hidden in the English-only admin area.
 */
export default function LangSwitch() {
  const { lang, setLang } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const itemRefs = useRef([]);

  // Close on a click outside or on Esc (focus goes back to the pill).
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Move focus to the current language when the menu opens.
  useEffect(() => {
    if (!open) return;
    const i = Math.max(0, LANGS.findIndex((l) => l.code === lang));
    itemRefs.current[i]?.focus();
  }, [open, lang]);

  if (isLangForced()) return null;

  const choose = (code) => {
    setOpen(false);
    if (code === lang) return;
    settingsStore.saveLanguage(code);
    setLang(code);
  };

  const onMenuKey = (e) => {
    const i = itemRefs.current.indexOf(document.activeElement);
    let to = null;
    if (e.key === "ArrowDown") to = (i + 1) % LANGS.length;
    else if (e.key === "ArrowUp") to = (i - 1 + LANGS.length) % LANGS.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = LANGS.length - 1;
    else if (e.key === "Tab") setOpen(false);
    if (to !== null) {
      e.preventDefault();
      itemRefs.current[to]?.focus();
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Language"
        className="inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-white/[.22] px-3 py-2.5 text-xs font-bold leading-4 text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
      >
        <Icon name="lang" size="sm" />
        {lang.toUpperCase()}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Language"
          onKeyDown={onMenuKey}
          className="absolute end-0 top-full z-50 mt-2 min-w-40 overflow-hidden rounded-[12px] border border-line bg-surface p-1 shadow-raised"
        >
          {LANGS.map((l, i) => {
            const current = l.code === lang;
            return (
              <button
                key={l.code}
                ref={(el) => (itemRefs.current[i] = el)}
                type="button"
                role="menuitemradio"
                aria-checked={current}
                onClick={() => choose(l.code)}
                className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-[8px] px-3 py-2 text-sm outline-none transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 ${current ? "font-semibold text-primary-text" : "text-fg"}`}
              >
                <span lang={l.code} dir={l.code === "ar" ? "rtl" : "ltr"}>{l.name}</span>
                {current && <Icon name="check" size="sm" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
