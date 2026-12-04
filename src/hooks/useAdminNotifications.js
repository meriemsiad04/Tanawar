import { useCallback, useEffect, useState } from "react";
import { getAdminNotifications } from "../services/adminNotificationsService.js";
import { playNotificationSound } from "../services/notificationSound.js";

const REFRESH_MS = 15_000;
const MAX_READ_IDS = 200;

// { read: [ids], lastAt: newest `at` already announced (null before the first load), muted }
const loadPrefs = (key) => {
  const empty = { read: [], lastAt: null, muted: false };
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return empty;
  }
};
const savePrefs = (key, patch) => {
  const next = { ...loadPrefs(key), ...patch };
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the bell still works, it just won't remember.
  }
  return next;
};

/**
 * The admin bell: polls every 15 s (also in a background tab, so it can ring there) and chimes once when
 * something newer than the last announced item arrives. The very first visit never rings for the backlog.
 * Returns { status, items (newest first, with `read`), unread, latestId, muted, setMuted, markRead, markAllRead }.
 */
export function useAdminNotifications(adminId) {
  const key = `tanawar.adminNotifications.${adminId}`;
  const [feed, setFeed] = useState({ status: "loading", items: [] });
  const [prefs, setPrefs] = useState(() => loadPrefs(key));

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const items = await getAdminNotifications();
        if (!active) return;
        // Read from storage, not state: another admin tab may already have announced these.
        const { lastAt, muted } = loadPrefs(key);
        const newest = items[0]?.at ?? "";
        if (lastAt === null || newest > lastAt) {
          if (lastAt !== null && !muted) playNotificationSound();
          savePrefs(key, { lastAt: newest });
        }
        setPrefs(loadPrefs(key));
        setFeed({ status: "ready", items });
      } catch {
        if (active) setFeed((f) => (f.status === "ready" ? f : { status: "error", items: [] }));
      }
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [key]);

  const markIds = useCallback(
    (ids) => setPrefs(savePrefs(key, { read: [...new Set([...loadPrefs(key).read, ...ids])].slice(-MAX_READ_IDS) })),
    [key]
  );

  const read = new Set(prefs.read);
  const items = feed.items.map((n) => ({ ...n, read: read.has(n.id) }));

  return {
    status: feed.status,
    items,
    unread: items.filter((n) => !n.read).length,
    latestId: items[0]?.id ?? null,
    muted: prefs.muted,
    setMuted: (muted) => {
      setPrefs(savePrefs(key, { muted }));
      if (!muted) playNotificationSound(); // lets the admin hear what it sounds like
    },
    markRead: (id) => markIds([id]),
    markAllRead: () => markIds(items.map((n) => n.id)),
  };
}
