import fr from "../../public/locales/fr/appFr.json";
import ar from "../../public/locales/ar/appAr.json";

/**
 * App-wide translation (French, Arabic). The English text itself is the key:
 * public/locales/{fr,ar}/app*.json map "English text" → translation.
 *
 * - Every string a page renders goes through translateProps() (see ./jsx-runtime.js), so plain text in JSX,
 *   labels kept in constants and error messages from the API are translated without touching each page.
 * - A key may hold {placeholders}: "{n} seats left" also translates "3 seats left". The translation can use
 *   the same names in any order.
 * - Missing entries stay in English, so nothing ever disappears.
 * - tr("text", { n }) translates explicitly (for document.title, confirm() and other text outside JSX).
 * - dateLocale() is the locale for toLocaleDateString / toLocaleTimeString.
 */
const DICTS = { fr, ar };
const DATE_LOCALES = { en: "en-GB", fr: "fr-FR", ar: "ar-DZ-u-nu-latn" };

let current = "en";
let forced = null; // the admin area stays in English

export const getLang = () => forced ?? current;
export const setCurrentLang = (lang) => {
  current = lang;
};
/** "en" while an English-only area (the admin) is rendering, null to follow the user's choice again. */
export const forceLang = (lang) => {
  forced = lang;
};
export const isLangForced = () => forced !== null;
export const dateLocale = () => DATE_LOCALES[getLang()] ?? "en-GB";

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));

/** Keys with {placeholders} become patterns, checked only when their longest literal part is in the text. */
const patternsCache = {};
function patternsOf(lang) {
  if (patternsCache[lang]) return patternsCache[lang];
  const list = [];
  for (const [key, value] of Object.entries(DICTS[lang] ?? {})) {
    if (!/\{\w+\}/.test(key) || typeof value !== "string") continue;
    const names = [];
    const parts = key.split(/\{(\w+)\}/);
    let src = "^";
    parts.forEach((p, i) => {
      if (i % 2) {
        names.push(p);
        src += "(.+?)";
      } else src += escape(p);
    });
    const hint = parts.filter((_, i) => i % 2 === 0).sort((a, b) => b.length - a.length)[0];
    list.push({ re: new RegExp(src + "$", "s"), names, value, hint });
  }
  // Longer keys first, so "{n} sessions today" wins over "{n} sessions".
  list.sort((a, b) => b.hint.length - a.hint.length);
  return (patternsCache[lang] = list);
}

const caches = {};
function lookup(lang, text) {
  const dict = DICTS[lang];
  if (!dict) return null;
  if (typeof dict[text] === "string") return dict[text];
  const cache = (caches[lang] ??= new Map());
  if (cache.has(text)) return cache.get(text);
  let found = null;
  for (const p of patternsOf(lang)) {
    if (p.hint && !text.includes(p.hint)) continue;
    const m = p.re.exec(text);
    if (!m) continue;
    const vars = {};
    p.names.forEach((n, i) => {
      vars[n] = lookup(lang, m[i + 1]) ?? m[i + 1]; // "{x} of {y}" where a part is itself translatable
    });
    found = fill(p.value, vars);
    break;
  }
  if (cache.size > 5000) cache.clear();
  cache.set(text, found);
  return found;
}

/** Translate one piece of text, keeping its surrounding spaces. Unknown text comes back unchanged. */
export function translateText(text) {
  const lang = getLang();
  if (lang === "en" || typeof text !== "string" || !/[A-Za-z]/.test(text)) return text;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  const core = m[2].replace(/\s+/g, " ");
  const out = lookup(lang, core);
  return out == null ? text : m[1] + out + m[3];
}

/** Explicit translation with variables: tr("{n} seats left", { n: 3 }). */
export function tr(text, vars) {
  const lang = getLang();
  const raw = lang === "en" ? text : (DICTS[lang]?.[text] ?? text);
  return vars ? fill(raw, vars) : raw;
}

// Text attributes. Translated on components too (icons from lucide-react render without this runtime).
const TEXT_PROPS = ["placeholder", "title", "aria-label", "alt", "aria-placeholder", "aria-roledescription", "aria-valuetext"];

/** Used by the JSX runtime on every element: translates text children and text attributes. */
export function translateProps(type, props) {
  if (getLang() === "en" || !props) return props;
  let next = props;
  const c = props.children;
  if (typeof c === "string") {
    const t = translateText(c);
    if (t !== c) next = { ...next, children: t };
  } else if (Array.isArray(c) && c.some((x) => typeof x === "string")) {
    // "You have " + 3 + " sessions": translate the whole sentence when it is only text and numbers.
    const whole = c.every((x) => typeof x === "string" || typeof x === "number") ? c.join("") : null;
    const t = whole === null ? whole : translateText(whole);
    if (whole !== null && t !== whole) next = { ...next, children: t };
    else {
      let changed = false;
      const arr = c.map((x) => {
        if (typeof x !== "string") return x;
        const t = translateText(x);
        if (t !== x) changed = true;
        return t;
      });
      if (changed) next = { ...next, children: arr };
    }
  }
  for (const k of TEXT_PROPS) {
    const v = props[k];
    if (typeof v === "string") {
      const t = translateText(v);
      if (t !== v) next = next === props ? { ...props, [k]: t } : Object.assign(next, { [k]: t });
    }
  }
  return next;
}
