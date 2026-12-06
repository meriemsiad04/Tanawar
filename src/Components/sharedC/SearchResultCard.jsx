import Icon from "../uiC/Icon.jsx";

// One look per kind of result: icon, tile colour (design tokens only) and label.
const TYPES = {
  session: { label: "Session", icon: "calendar", tile: "bg-primary text-white" },
  module: { label: "Module", icon: "books", tile: "bg-highlight text-ink" },
  student: { label: "Student", icon: "user", tile: "bg-accent text-white" },
};

/**
 * SearchResultCard: one search result, shown as a card that links to the item.
 *
 * `result`: { type: "session" | "module" | "student", title, subtitle?, href }
 * `active`: highlights the card (used for keyboard navigation in the search bar).
 * `onNavigate`: called when the card is clicked (e.g. to close the results panel).
 * `id`: optional DOM id (the search bar uses it for aria-activedescendant).
 *
 * It is a plain link, like the other cards, because the app navigates by pathname.
 * Text is rendered by React (escaped), never as raw HTML.
 */
export default function SearchResultCard({ result, active = false, onNavigate, id }) {
  const { type, title, subtitle, href } = result;
  const meta = TYPES[type] ?? TYPES.session;

  return (
    <a
      id={id}
      href={href}
      onClick={onNavigate}
      aria-current={active ? "true" : undefined}
      className={`group flex items-center gap-3.5 rounded-[18px] border bg-surface p-3.5 transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${
        active ? "border-primary ring-4 ring-primary/30" : "border-line"
      }`}
    >
      <span className={`flex size-11 shrink-0 items-center justify-center rounded-[14px] ${meta.tile}`}>
        <Icon name={meta.icon} size="md" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[15px] font-bold leading-5 text-fg group-hover:text-primary-text">{title}</span>
        {subtitle && <span className="truncate text-xs leading-4 text-fg-2">{subtitle}</span>}
      </span>
      <span className="shrink-0 rounded-full border border-line px-2.5 py-0.5 text-xs font-bold leading-4 text-fg-2">{meta.label}</span>
    </a>
  );
}
