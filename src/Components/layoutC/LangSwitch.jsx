import Icon from "../uiC/Icon.jsx";
import { LANG_CODES, useI18n } from "../../hooks/useI18n.js";
import { settingsStore } from "../../services/settingsService.js";

/**
 * Language pill (dark variant). Cycles EN → FR → AR through the i18n provider, so every translated
 * section updates at once. Signed-in students also keep the choice on their account (best effort).
 */
export default function LangSwitch() {
  const { lang, setLang } = useI18n();
  const code = lang.toUpperCase();

  const toggle = () => {
    const next = LANG_CODES[(LANG_CODES.indexOf(lang) + 1) % LANG_CODES.length];
    setLang(next);
    settingsStore.saveLanguage(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Language: ${code}. Click to switch`}
      className="inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-white/[.22] px-3 py-2.5 text-xs font-bold leading-4 text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
    >
      <Icon name="lang" size="sm" />
      {code}
    </button>
  );
}
