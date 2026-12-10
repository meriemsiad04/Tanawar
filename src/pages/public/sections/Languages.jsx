import SectionTitle from "../../../Components/uiC/SectionTitle.jsx";
import LangCard from "../../../Components/sharedC/LangCard.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import { useI18n } from "../../../hooks/useI18n.js";

// Each language presents itself in its own words (not translated). Picking one switches the site to it.
const LANGS = [
  { code: "AR", lang: "ar", language: "العربية", tagline: "نتعلّم معًا. نتشارك ما نعرفه." },
  { code: "FR", lang: "fr", language: "Français", tagline: "Apprenons ensemble. Partagez ce que vous savez." },
  { code: "EN", lang: "en", language: "English", tagline: "Learn together. Share what you know." },
];

export default function Languages() {
  const { lang, setLang } = useI18n();
  return (
    <section
      id="languages"
      className="mx-auto w-full max-w-[1440px] flex scroll-mt-4 flex-col gap-12 px-6 pt-24 lg:flex-row lg:items-center lg:px-16"
    >
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3.5">
        <SectionTitle eyebrow="Languages" maxWidth="max-w-[600px]" className="gap-3.5">
          Study in your language
        </SectionTitle>
        <p className="max-w-[560px] text-lg leading-[29px] text-fg-2">
          Your teacher is a student too. They speak your language and can help you learn in the way that works best for you. You can also share your knowledge with other students in your language.
        </p>
        <div className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3.5 py-2">
          <Icon name="lang" size="sm" className="text-accent-ink" />
          <span className="text-sm font-bold leading-5 text-accent-ink">
            We’ve got you covered in each tongue
          </span>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        {LANGS.map((l) => (
          <LangCard key={l.code} {...l} selected={l.lang === lang} onSelect={() => setLang(l.lang)} />
        ))}
      </div>
    </section>
  );
}
