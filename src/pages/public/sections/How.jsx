import SectionTitle from "../../../Components/uiC/SectionTitle.jsx";
import Reveal from "../../../Components/motion/Reveal.jsx";
import StepCard from "../../../Components/sharedC/StepCard.jsx";
import { useI18n } from "../../../hooks/useI18n.js";

const STEPS = [
  { icon: "userCheck", n: 1 },
  { icon: "search", n: 2 },
  { icon: "plusCircle", n: 3 },
  { icon: "star", n: 4 },
];

export default function How() {
  const { t } = useI18n();
  return (
    <section id="how" className="mx-auto w-full max-w-[1440px] flex scroll-mt-4 flex-col gap-12 px-6 pt-24 lg:px-16">
      <Reveal>
        <SectionTitle eyebrow={t("landing.how.eyebrow")}>
          {t("landing.how.title")}
        </SectionTitle>
      </Reveal>

      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {STEPS.map(({ icon, n }, i) => (
          <Reveal key={n} delay={150 + i * 150} className="[&>*]:h-full">
            <StepCard icon={icon} number={String(n).padStart(2, "0")} title={t(`landing.how.s${n}Title`)}>
              {t(`landing.how.s${n}Text`)}
            </StepCard>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
