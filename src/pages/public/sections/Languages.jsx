import SectionTitle from "../../../Components/uiC/SectionTitle.jsx";
import LangCard from "../../../Components/sharedC/LangCard.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import { useI18n } from "../../../hooks/useI18n.js";

export default function Languages() {
  const { t } = useI18n();
  return (
    <section
      id="languages"
      className="mx-auto w-full max-w-[1440px] flex scroll-mt-4 flex-col gap-12 px-6 pt-24 lg:flex-row lg:items-center lg:px-16"
    >
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3.5">
        <SectionTitle eyebrow={t("landing.languages.eyebrow")} maxWidth="max-w-[600px]" className="gap-3.5">
          {t("landing.languages.title")}
        </SectionTitle>
        <p className="max-w-[560px] text-lg leading-[29px] text-fg-2">{t("landing.languages.text")}</p>
        <div className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3.5 py-2">
          <Icon name="lang" size="sm" className="text-accent-ink" />
          <span className="text-sm font-bold leading-5 text-accent-ink">{t("landing.languages.pill")}</span>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        <LangCard
          code="FR"
          language="Français"
          tagline="Apprenons ensemble. Partagez ce que vous savez."
        />
        <LangCard
          code="EN"
          language="English"
          tagline="Learn together. Share what you know."
          selected
        />
      </div>
    </section>
  );
}
