import SectionTitle from "../../../Components/uiC/SectionTitle.jsx";
import Reveal from "../../../Components/motion/Reveal.jsx";
import FeatureCard from "../../../Components/sharedC/FeatureCard.jsx";
import { useI18n } from "../../../hooks/useI18n.js";

export default function Features() {
  const { t } = useI18n();
  // Built inside the component so titles, text and tags follow the selected language.
  const FEATURES = [
    {
      icon: "spark",
      variant: "accent",
      title: t("landing.features.recsTitle"),
      text: t("landing.features.recsText"),
      tags: ["L3 Informatique", "Bases de données", t("landing.features.tomorrow")],
    },
    {
      icon: "lock",
      title: t("landing.features.privateTitle"),
      text: t("landing.features.privateText"),
    },
    {
      icon: "paperclip",
      title: t("landing.features.resourcesTitle"),
      text: t("landing.features.resourcesText"),
    },
    {
      icon: "calendar",
      title: t("landing.features.instantTitle"),
      text: t("landing.features.instantText"),
    },
    {
      icon: "check",
      variant: "primary",
      title: t("landing.features.hostsTitle"),
      text: t("landing.features.hostsText"),
      tags: ["★ 4.9", t("landing.features.sessionsHosted", { n: 34 }), t("landing.features.verified")],
    },
    {
      icon: "video",
      title: t("landing.features.classroomTitle"),
      text: t("landing.features.classroomText"),
    },
  ];

  return (
    <section id="features" className="mx-auto w-full max-w-[1440px] flex scroll-mt-4 flex-col gap-5 px-6 pt-24 lg:px-16">
      <Reveal className="pb-7">
        <SectionTitle eyebrow={t("landing.features.eyebrow")}>
          {t("landing.features.title")}
        </SectionTitle>
      </Reveal>

      {/* Two rows of three on desktop (same visual order as the design) */}
      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(({ text, ...card }, i) => (
          <Reveal key={card.title} scale delay={(i % 3) * 150} className="[&>*]:h-full">
            <FeatureCard {...card}>{text}</FeatureCard>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
