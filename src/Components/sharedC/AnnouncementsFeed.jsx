import { useEffect, useState } from "react";
import Icon from "../uiC/Icon.jsx";
import { ANNOUNCEMENT_CATEGORIES, labelOf, myAnnouncements } from "../../services/communicationService.js";
import { dateLocale } from "../../i18n/translate.js";

const DISMISSED_KEY = "tanawar.dismissedAnnouncements";
const readDismissed = () => {
  try {
    const ids = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
};
const TONES = {
  urgent: "border-live/30 bg-danger-soft",
  important: "border-warn/30 bg-warn-soft",
  normal: "border-line bg-surface",
};
const ICONS = { urgent: "alert", important: "megaphone", normal: "megaphone" };

/**
 * Student dashboard: the announcements published for this student (Admin > Announcements), urgent first. Each can be
 * dismissed on this device. Shows nothing when there are none, or when the server can't be reached.
 */
export default function AnnouncementsFeed() {
  const [items, setItems] = useState([]);
  const [dismissed, setDismissed] = useState(readDismissed);
  const [expanded, setExpanded] = useState(null);

  useEffect(() => {
    let active = true;
    myAnnouncements().then(
      (list) => active && Array.isArray(list) && setItems(list),
      () => {}, // no server or no permission: the dashboard simply has no announcements
    );
    return () => {
      active = false;
    };
  }, []);

  const visible = items.filter((a) => !dismissed.includes(a.id));
  if (!visible.length) return null;

  const dismiss = (id) => {
    // Keep only ids still published, so the list doesn't grow forever.
    const next = [...dismissed.filter((d) => items.some((a) => a.id === d)), id];
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked: dismissed for this visit only */
    }
  };

  return (
    <section aria-label="Announcements" className="flex flex-col gap-2.5">
      {visible.slice(0, 3).map((a) => {
        const long = a.body.length > 180;
        const open = expanded === a.id;
        return (
          <article key={a.id} className={`flex items-start gap-3 rounded-[18px] border px-4 py-3.5 ${TONES[a.priority] ?? TONES.normal}`}>
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-surface text-primary-text">
              <Icon name={ICONS[a.priority] ?? "megaphone"} size="sm" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="flex flex-wrap items-baseline gap-x-2 text-[15px] font-bold leading-5 text-fg">
                {a.title}
                <span className="text-xs font-semibold text-fg-3">
                  {labelOf(ANNOUNCEMENT_CATEGORIES, a.category)} · {new Date(a.publishedAt).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" })}
                </span>
              </p>
              <p className={`whitespace-pre-line text-[13px] leading-5 text-fg-2 ${long && !open ? "line-clamp-2" : ""}`}>{a.body}</p>
              {long && (
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : a.id)}
                  className="cursor-pointer self-start text-[13px] font-bold text-primary-text hover:underline"
                >
                  {open ? "Show less" : "Read more"}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(a.id)}
              aria-label={`Dismiss “${a.title}”`}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-fg-3 hover:bg-surface hover:text-fg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30"
            >
              <Icon name="close" size="sm" />
            </button>
          </article>
        );
      })}
    </section>
  );
}
