import Reveal from "../../../Components/motion/Reveal.jsx";
import StatCard from "../../../Components/sharedC/StatCard.jsx";
import { useI18n } from "../../../hooks/useI18n.js";

/** Floating stats card — overlaps the bottom of the hero by 84px. */
export default function Stats() {
  const { t } = useI18n();
  const STATS = [
    { icon: "cap", tone: "bg-accent-soft", iconClassName: "text-accent-ink", value: "2,480", label: t("landing.stats.students") },
    { icon: "books", tone: "bg-primary-soft", iconClassName: "text-primary-text", value: "312", label: t("landing.stats.modules") },
    { icon: "clock", tone: "bg-warn-soft", iconClassName: "text-warn", value: "1,260", label: t("landing.stats.sessions") },
    { icon: "star", tone: "bg-accent-soft", iconClassName: "text-accent-ink", value: "4.8 / 5", label: t("landing.stats.rating") },
  ];

  return (
    <section className="relative z-10 mx-auto w-full max-w-[1440px] -mt-[84px] px-6 lg:px-16">
      <Reveal className="grid gap-6 rounded-3xl border border-transparent bg-surface px-7 py-[30px] shadow-raised sm:grid-cols-2 lg:grid-cols-4 lg:px-9 dark:border-line">
        {STATS.map((s) => (
          <StatCard key={s.label} {...s} />
        ))}
      </Reveal>
    </section>
  );
}
