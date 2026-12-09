/**
 * Session reminders: shortly before a scheduled session starts, its host and every participant get a
 * "session_reminder" notification (shown by GET /notifications as "“Title” starts at 18:00.").
 *
 * - Only approved, scheduled sessions (an instant session starts at once, a pending one isn't published yet).
 * - Sent once per person and session: a run never repeats a reminder that already exists.
 * - A student who turned "Reminders" off in their settings gets none: the notifications trigger
 *   (002_functions.sql) silently skips the insert.
 * - Someone who joins after the reminder went out still gets one on the next run, if the session hasn't started.
 */
import { query } from "../db.js";

/** How long before the start the reminder goes out. */
export const REMINDER_LEAD_MINUTES = 30;
const EVERY_MS = 60_000; // every minute, so a reminder is at most a minute late

/** Creates the reminders that are due. Returns how many rows were inserted. */
export async function sendSessionReminders(leadMinutes = REMINDER_LEAD_MINUTES) {
  const { rowCount } = await query(
    `insert into notifications (recipient_id, type, session_id)
     select r.user_id, 'session_reminder', s.id
       from study_sessions s
       cross join lateral (
         select s.host_id as user_id
         union
         select sm.user_id from session_members sm where sm.session_id = s.id
       ) r
      where s.status = 'approved'
        and s.type = 'scheduled'
        and s.starts_at > now()
        and s.starts_at <= now() + make_interval(mins => $1)
        and not exists (select 1 from notifications n
                         where n.type = 'session_reminder' and n.session_id = s.id and n.recipient_id = r.user_id)`,
    [leadMinutes],
  );
  return rowCount;
}

/** Runs once now, then every minute while the server is up. A failed run is logged and retried next time. */
export function startReminderJob() {
  const run = () => sendSessionReminders().catch((err) => console.error("session reminders failed:", err.message));
  run();
  return setInterval(run, EVERY_MS).unref();
}
