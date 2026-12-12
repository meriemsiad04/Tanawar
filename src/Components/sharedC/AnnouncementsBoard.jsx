import { useCallback, useState } from "react";
import Icon from "../uiC/Icon.jsx";
import { useAsync } from "../../hooks/useAsync.js";
import { CATEGORIES, PRIORITIES, getMyAnnouncements } from "../../services/announcementsService.js";

const SHOWN = 3;
const LONG = 220; // characters before a message is folded behind "Read more"
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

const TONE = {
  urgent: "border-live/40 bg-danger-soft",
  important: "border-warn/40 bg-warn-soft",
  normal: "border-line bg-surface",
};

function Item({ a }) {
  const [open, setOpen] = useState(false);
  const long = a.body.length > LONG;
  const category = CATEGORIES[a.category] ?? CATEGORIES.general;
  return (
    <li className={`flex gap-3 rounded-[16px] border p-4 ${TONE[a.priority] ?? TONE.normal}`}>
      <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface text-primary-text">
        <Icon name={category.icon} size="sm" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-fg-3">
          <span>{category.label}</span>
          {a.priority !== "normal" && <span className={`rounded-full px-2 py-0.5 ${a.priority === "urgent" ? "bg-live text-white" : "bg-warn text-white dark:text-ink"}`}>{PRIORITIES[a.priority].label}</span>}
          <span className="ml-auto font-semibold">{day(a.publishedAt)}</span>
        </div>
        <h3 className="text-[15px] font-extrabold leading-5 text-fg">{a.title}</h3>
        <p className="whitespace-pre-line break-words text-[13px] leading-5 text-fg-2">{long && !open ? `${a.body.slice(0, LONG).trimEnd()}…` : a.body}</p>
        {long && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="w-fit cursor-pointer rounded text-[13px] font-bold text-primary-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            {open ? "Show less" : "Read more"}
          </button>
        )}
        {a.expiresAt && <p className="text-xs text-fg-3">Until {day(a.expiresAt)}</p>}
      </div>
    </li>
  );
}

/**
 * Dashboard "Announcements": what the admins published for this student (their faculty and level), urgent first.
 * Shows nothing while loading, when there are none or when they can't be loaded: it is an extra, never a blocker.
 */
export default function AnnouncementsBoard() {
  const { status, data } = useAsync(useCallback(() => getMyAnnouncements(), []));
  const [all, setAll] = useState(false);
  if (status !== "ready" || !data.length) return null;
  const items = all ? data : data.slice(0, SHOWN);
  return (
    <section aria-labelledby="announcements-title" className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 id="announcements-title" className="flex items-center gap-2 text-lg font-extrabold leading-6 text-fg">
          <Icon name="megaphone" size="sm" className="text-primary-text" /> Announcements
        </h2>
        {data.length > SHOWN && (
          <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="cursor-pointer rounded text-sm font-bold text-primary-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            {all ? "Show fewer" : `Show all (${data.length})`}
          </button>
        )}
      </div>
      <ul className="flex flex-col gap-2.5">
        {items.map((a) => <Item key={a.id} a={a} />)}
      </ul>
    </section>
  );
}
