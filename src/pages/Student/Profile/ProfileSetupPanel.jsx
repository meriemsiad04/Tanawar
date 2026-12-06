import Avatar from "../../../Components/uiC/Avatar.jsx";
import Icon from "../../../Components/uiC/Icon.jsx";
import logoMark from "../../../assets/logo/logo.svg";

const STEPS = [
  { label: "Your name", done: (p) => Boolean(p.fullName?.trim()) },
  { label: "Major and level", done: (p) => Boolean(p.major && p.level) },
  { label: "A photo", done: (p) => Boolean(p.avatarUrl) },
  { label: "A short bio", done: (p) => Boolean(p.bio?.trim()) },
  { label: "Modules you're good at", done: (p) => Boolean(p.strongModules?.length) },
];

const initialsOf = (name = "") => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

/** Side panel of first-login setup: greeting, completion progress and a live preview of the student's card. */
export default function ProfileSetupPanel({ profile }) {
  const p = profile ?? {};
  const firstName = p.fullName?.trim().split(/\s+/)[0];
  const done = STEPS.filter((s) => s.done(p)).length;
  const percent = Math.round((done / STEPS.length) * 100);
  const modules = p.strongModules ?? [];

  return (
    <aside className="relative flex w-full max-w-[720px] flex-col gap-6 overflow-hidden rounded-[24px] bg-gradient-to-br from-ink via-ink-2 to-primary p-6 text-white lg:sticky lg:top-6 lg:w-[340px] lg:shrink-0">
      <img src={logoMark} alt="" className="pointer-events-none absolute -right-6 -top-4 h-44 w-auto opacity-20" />

      <div className="relative flex flex-col gap-2">
        <p className="flex items-center gap-1.5 text-[13px] font-bold text-highlight">
          <Icon name="spark" size="sm" /> Welcome to TANAWAR
        </p>
        <p className="text-2xl font-extrabold leading-8">{firstName ? `Hi ${firstName}, let’s get you seen` : "Let’s get you seen"}</p>
        <p className="text-sm leading-5 text-on-dark-2">This is the card other students will find you by.</p>
      </div>

      <div className="relative flex flex-col items-center gap-2 rounded-[20px] bg-surface p-5 text-center text-fg shadow-pop">
        <Avatar initials={initialsOf(p.fullName) || "?"} src={p.avatarUrl} size={72} />
        <p className="text-base font-extrabold">{p.fullName?.trim() || "Your name"}</p>
        <p className="text-[13px] text-fg-2">{[p.major, p.level].filter(Boolean).join(" · ") || "Major · Level"}</p>
        {p.bio?.trim() && <p className="line-clamp-3 break-words text-[13px] text-fg-3">{p.bio.trim()}</p>}
        {modules.length > 0 && (
          <ul className="flex flex-wrap justify-center gap-1.5 pt-1">
            {modules.map((m) => (
              <li key={m} className="rounded-full bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary-text">{m}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="relative flex flex-col gap-3">
        <div className="flex items-center justify-between text-[13px] font-bold">
          <span id="profile-progress">Profile progress</span>
          <span className="text-highlight">{percent}%</span>
        </div>
        <div role="progressbar" aria-labelledby="profile-progress" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-white/15">
          <div className="h-full rounded-full bg-highlight transition-[width] duration-500" style={{ width: `${percent}%` }} />
        </div>
        <ul className="flex flex-col gap-1.5 text-[13px]">
          {STEPS.map((s) => {
            const ok = s.done(p);
            return (
              <li key={s.label} className={`flex items-center gap-2 ${ok ? "text-white" : "text-on-dark-2"}`}>
                {ok ? <Icon name="check" size="sm" label="Done" className="text-highlight" /> : <span className="mx-[3px] size-3 rounded-full border border-white/40" />}
                {s.label}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
