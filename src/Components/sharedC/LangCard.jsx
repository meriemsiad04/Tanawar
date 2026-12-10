/**
 * Language option card (code chip + name + tagline). `selected` adds the accent 2px border.
 * With `onSelect` it is a button (the landing page's language picker). `lang` marks the text's own language.
 */
export default function LangCard({ code, language, tagline, selected = false, onSelect, lang }) {
  const Tag = onSelect ? "button" : "div";
  return (
    <Tag
      {...(onSelect && { type: "button", onClick: onSelect, "aria-pressed": selected })}
      className={`flex w-full items-center justify-between gap-4 rounded-[18px] bg-surface px-[22px] py-5 text-start ${
        selected ? "border-2 border-accent" : "border border-line"
      } ${onSelect ? "cursor-pointer transition-colors hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40" : ""}`}
    >
      <div lang={lang} className="flex flex-col gap-1">
        <p className="text-[17px] font-bold leading-6 text-fg">{language}</p>
        <p className="text-[15px] leading-[23px] text-fg-2">{tagline}</p>
      </div>
      <span className="flex size-[46px] shrink-0 items-center justify-center rounded-xl bg-ink text-sm dark:bg-ink-2 font-bold text-white">
        {code}
      </span>
    </Tag>
  );
}
