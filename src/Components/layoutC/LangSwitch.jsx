import { useI18n } from "../../hooks/useI18n.js";
import { isLangForced } from "../../i18n/translate.js";
import { settingsStore } from "../../services/settingsService.js";
import Icon from "../uiC/Icon.jsx";

const LANGS = ["en", "fr", "ar"];
const NAMES = { en: "English", fr: "Français", ar: "العربية" };

/**
 * Language pill: English → Français → العربية. Signed-in students also keep the choice on their account
 * (Settings → Preferences → Language), so it follows them to every device. Hidden in the English-only admin area.
 */
export default function LangSwitch() {
  const { lang, setLang } = useI18n();
  if (isLangForced()) return null;

  const next = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length];
  const toggle = () => {
    settingsStore.saveLanguage(next);
    setLang(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Language: ${NAMES[lang]}. Switch to ${NAMES[next]}`}
      title={NAMES[next]}
      className="inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-white/[.22] px-3 py-2.5 text-xs font-bold leading-4 text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
    >
      <Icon name="lang" size="sm" />
      {lang.toUpperCase()}
    </button>
  );
}
