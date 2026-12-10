import { Fragment, useCallback, useLayoutEffect, useMemo, useState } from "react";
import { I18nContext } from "../hooks/useI18n.js";
import { getLang, setCurrentLang, tr } from "./translate.js";
import en from "../../public/locales/en/commonEn.json";
import fr from "../../public/locales/fr/commonFr.json";
import ar from "../../public/locales/ar/commonAr.json";

const DICTS = { en, fr, ar };
const RTL = new Set(["ar"]);
const KEY = "lang";

/** ?lang=ar wins (handy for testing), then the saved choice, then English. */
function initialLang() {
  try {
    const q = new URLSearchParams(window.location.search).get("lang")?.toLowerCase();
    if (q && DICTS[q]) return q;
    const saved = localStorage.getItem(KEY);
    if (saved && DICTS[saved]) return saved;
  } catch {
    /* storage blocked */
  }
  return "en";
}

const lookup = (dict, key) => key.split(".").reduce((o, k) => o?.[k], dict);

/**
 * Languages: English, French, Arabic (right to left).
 * - Landing page strings use keys: t("landing.hero.cta") → public/locales/{lang}/common*.json.
 * - Everything else is translated by its English text (src/i18n/translate.js, public/locales/{fr,ar}/app*.json).
 * The choice is saved in this browser and, for students, in their settings (StudentLayout syncs it).
 * Changing language re-renders the whole app, and sets <html lang dir> so Arabic reads right to left.
 */
export default function I18nProvider({ children }) {
  const [lang, setLangState] = useState(initialLang);
  setCurrentLang(lang); // before the children render, so they read the new language

  // getLang(): the admin area stays English (and left to right) whatever the choice (App.jsx → forceLang).
  useLayoutEffect(() => {
    const shown = getLang();
    document.documentElement.lang = shown;
    document.documentElement.dir = RTL.has(shown) ? "rtl" : "ltr";
  }, [lang]);

  const setLang = useCallback((next) => {
    if (!DICTS[next]) return;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* the choice just won't persist */
    }
    setLangState(next);
  }, []);

  const value = useMemo(() => {
    const t = (key, vars) => {
      const raw = lookup(DICTS[lang], key) ?? lookup(DICTS.en, key) ?? (key.includes(".") ? key : tr(key));
      if (typeof raw !== "string" || !vars) return raw;
      return raw.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
    };
    return { lang, dir: RTL.has(lang) ? "rtl" : "ltr", setLang, t };
  }, [lang, setLang]);

  // key: a new language remounts the app so every page renders its text again.
  return (
    <I18nContext.Provider value={value}>
      <Fragment key={lang}>{children}</Fragment>
    </I18nContext.Provider>
  );
}
