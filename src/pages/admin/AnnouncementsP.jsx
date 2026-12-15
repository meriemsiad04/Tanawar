import { useEffect, useState } from "react";
import Icon from "../../Components/uiC/Icon.jsx";
import { hasPermission } from "../../services/adminSystemService.js";
import { getSession } from "../../services/authService.js";
import AnnouncementsPanel from "./announcements/AnnouncementsPanel.jsx";
import FeedbackPanel from "./announcements/FeedbackPanel.jsx";

const TABS = [
  { key: "announcements", label: "Announcements", icon: "megaphone", view: "announcements.view", change: "announcements.manage" },
  { key: "feedback", label: "Feedback", icon: "message", view: "feedback.view", change: "feedback.respond" },
];

/**
 * Admin: Announcements & Feedback (/admin/announcements, tabs #announcements / #feedback).
 * Announcements reach students on their dashboard; feedback is what students send back from the Help page.
 * Spec + backend contract: docs/announcements-feedback.md. A tab is offered only to operators who can read it, and the
 * buttons only to those who can change things; the server enforces both.
 */
export default function AnnouncementsP() {
  const user = getSession()?.user;
  const tabs = TABS.filter((t) => hasPermission(user, t.view));
  const readTab = () => {
    const h = window.location.hash.slice(1);
    return tabs.find((t) => t.key === h)?.key ?? tabs[0]?.key;
  };
  const [tab, setTab] = useState(readTab);
  const [notice, setNotice] = useState({ text: "", tone: "ok" });
  const [open, setOpen] = useState(null); // feedback still to answer, for the tab badge

  useEffect(() => {
    const onHash = () => setTab(readTab());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }); // re-bound each render so readTab sees the current tabs

  const selectTab = (key) => {
    setTab(key);
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${key}`);
  };
  const say = (text, tone = "ok") => setNotice({ text, tone });
  const current = tabs.find((t) => t.key === tab);

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-[-0.01em] text-fg">Announcements &amp; Feedback</h1>
        <p className="max-w-[720px] text-sm leading-5 text-fg-2">
          Publish messages that appear on the student dashboard, and read, answer and track what students send back.
        </p>
      </header>

      {notice.text && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`animate-dialog-in flex items-start gap-2 rounded border px-4 py-3 text-sm font-semibold ${
            notice.tone === "error" ? "border-live/25 bg-danger-soft text-live" : "border-primary/25 bg-primary-soft text-primary-text"
          }`}
        >
          <Icon name={notice.tone === "error" ? "alert" : "check"} size="sm" className="mt-px" />
          <span className="flex-1">{notice.text}</span>
          <button type="button" onClick={() => say("")} aria-label="Dismiss" className="cursor-pointer rounded opacity-70 hover:opacity-100">
            <Icon name="close" size="sm" />
          </button>
        </div>
      )}

      <div className="flex flex-col gap-4">
        {tabs.length > 1 && (
          <div role="tablist" aria-label="Announcements and feedback" className="inline-flex w-fit max-w-full gap-1 overflow-x-auto rounded-md bg-surface-2 p-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`ann-tab-${t.key}`}
                aria-selected={tab === t.key}
                aria-controls={`ann-panel-${t.key}`}
                onClick={() => selectTab(t.key)}
                className={`flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded px-4 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 ${
                  tab === t.key ? "bg-surface text-fg shadow-sm" : "text-fg-2 hover:text-fg"
                }`}
              >
                <Icon name={t.icon} size="sm" />
                {t.label}
                {t.key === "feedback" && open ? <span className="rounded-full bg-warn px-1.5 py-0.5 text-[11px] leading-none text-white dark:text-ink">{open}</span> : null}
              </button>
            ))}
          </div>
        )}

        {current && (
          <div role="tabpanel" id={`ann-panel-${current.key}`} aria-labelledby={`ann-tab-${current.key}`}>
            {current.key === "announcements" ? (
              <AnnouncementsPanel canManage={hasPermission(user, current.change)} onNotice={say} />
            ) : (
              <FeedbackPanel canRespond={hasPermission(user, current.change)} onNotice={say} onCount={setOpen} />
            )}
          </div>
        )}
      </div>
    </>
  );
}
