import Icon from "../uiC/Icon.jsx";
import Disclosure from "../uiC/Disclosure.jsx";
import { timeAgo } from "../../hooks/useNotifications.js";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";

const KINDS = {
  registration: { icon: "userPlus", href: "/admin/registrations", text: (n) => `${n.actor} registered and is waiting for verification.` },
  resubmission: { icon: "userCheck", href: "/admin/registrations", text: (n) => `${n.actor} sent a new verification document.` },
  sessionRequest: { icon: "calendarPlus", href: "/admin/sessions/approvals", text: (n) => `${n.actor} asked to publish “${n.subject}”.` },
  session: { icon: "calendar", href: "/admin/sessions", text: (n) => `${n.actor} created the session “${n.subject}”.` },
};

/** Admin navbar bell: unread badge, the latest notifications and the sound switch. */
export default function AdminNotificationBell({ status, items, unread, muted, setMuted, markRead, markAllRead }) {
  const known = items.filter((n) => KINDS[n.type]);

  return (
    <Disclosure
      label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      triggerClassName={`relative flex size-[38px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-fg-2 ${FOCUS}`}
      trigger={() => (
        <>
          <Icon name="bell" />
          {unread > 0 && (
            <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-live px-1 text-[10px] font-bold leading-[18px] tabular-nums text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </>
      )}
      // Fixed on small screens: the bell isn't at the right edge there, so an anchored panel would overflow.
      panelClassName="max-sm:!fixed max-sm:inset-x-3 max-sm:top-[68px] sm:right-0 sm:mt-2 sm:w-[360px]"
    >
      <div className="flex items-center gap-2 border-b border-line px-3 pb-2 pt-1">
        <p className="flex-1 text-sm font-bold text-fg">Notifications</p>
        {unread > 0 && (
          <button type="button" onClick={markAllRead} className={`cursor-pointer rounded px-2 py-1 text-[13px] font-bold ${FOCUS}`}>
            Mark all read
          </button>
        )}
        <button
          type="button"
          onClick={() => setMuted(!muted)}
          aria-pressed={!muted}
          aria-label="Notification sound"
          title={muted ? "Sound off" : "Sound on"}
          className={`flex size-8 cursor-pointer items-center justify-center rounded ${FOCUS}`}
        >
          <Icon name={muted ? "volumeOff" : "volume"} size="sm" />
        </button>
      </div>

      {status !== "ready" || !known.length ? (
        <p role="status" className="px-3 py-8 text-center text-[13px] text-fg-2">
          {status === "loading" ? "Loading notifications…" : status === "error" ? "Notifications aren’t available right now." : "You’re all caught up."}
        </p>
      ) : (
        <ul className="max-h-[min(420px,60vh)] overflow-y-auto pt-1.5">
          {known.map((n) => {
            const kind = KINDS[n.type];
            return (
              <li key={n.id}>
                <a
                  href={kind.href}
                  onClick={() => markRead(n.id)}
                  className={`flex items-start gap-3 rounded px-3 py-2.5 ${FOCUS} ${n.read ? "hover:bg-surface-2" : "bg-primary-soft"}`}
                >
                  <Icon name={kind.icon} size="sm" className="mt-0.5 text-primary-text" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={`text-[13px] leading-[18px] text-fg ${n.read ? "" : "font-bold"}`}>{kind.text(n)}</span>
                    <span className="text-xs text-fg-3">{timeAgo(n.at)}</span>
                  </span>
                  {!n.read && <span role="img" aria-label="Unread" className="mt-1.5 size-2 shrink-0 rounded-full bg-live" />}
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </Disclosure>
  );
}
