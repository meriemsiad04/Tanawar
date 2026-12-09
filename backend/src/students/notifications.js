/**
 * /notifications: the signed-in student's notifications (bell badge, preview pop-up, Notifications page).
 * Contract: header of src/services/notificationsService.js (frontend):
 *   GET  /notifications           → [{ id, kind, text, createdAt (ISO), read, href?, request?: { id, status } }]  newest first
 *   POST /notifications/:id/read  → 204
 *   POST /notifications/read-all  → 204
 *
 * The database stores references (type + ids), never text (db/README.md), and creates the rows itself:
 * join requests, approvals, cancellations, ratings, friend requests... (db/migrations/002_functions.sql).
 * It also skips the ones the student turned off in their settings. Here we only read them and write the text.
 *
 * kind: "request" | "approved" | "declined" | "reminder" | "rating" | "info". The frontend has icons for
 * request, approved, reminder and rating; any other kind falls back to the bell icon.
 * request is set only on a join request the student received as host: { id, status: "pending" | "approved" | "declined" },
 * answered with POST /join-requests/:id/approve | /decline (which also marks the notification read).
 */
import { Router } from "express";
import { query } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { TIME_ZONE } from "../sessions/attendance.js";

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth, requireVerified);

/** How many notifications the list returns (newest first). Older ones stay in the database. */
export const NOTIFICATIONS_LIMIT = 50;

const REQUEST_STATUS = { pending: "pending", accepted: "approved", rejected: "declined" };

const quote = (title) => `“${title ?? "a session"}”`;
const someone = (name) => name ?? "Someone";

/** One database row → what the frontend shows. */
export function toNotification(row) {
  const actor = someone(row.actor_name);
  const session = quote(row.session_title);
  const sessionHref = row.session_public_id ? `/app/classroom/${row.session_public_id}` : "/app/bookings";
  const base = { id: String(row.id), createdAt: new Date(row.created_at).toISOString(), read: row.read_at !== null };

  switch (row.type) {
    case "join_request_received": {
      const status = REQUEST_STATUS[row.request_status];
      return {
        ...base,
        kind: "request",
        text: status
          ? `${actor} asked to join your session ${session}.`
          : `${actor} asked to join your session ${session}, then cancelled the request.`,
        href: sessionHref,
        ...(status && { request: { id: String(row.join_request_id), status } }),
      };
    }
    case "join_request_accepted":
      return { ...base, kind: "approved", text: `${actor} approved your request to join ${session}.`, href: sessionHref };
    case "join_request_rejected":
      return { ...base, kind: "declined", text: `${actor} declined your request to join ${session}.`, href: "/app/sessions" };
    case "session_approved":
      return { ...base, kind: "approved", text: `Your session ${session} was approved.`, href: sessionHref };
    case "session_rejected":
      return { ...base, kind: "declined", text: `Your session ${session} was not approved.`, href: "/app/bookings" };
    case "session_cancelled":
      return { ...base, kind: "declined", text: `${actor} cancelled the session ${session}.`, href: "/app/sessions" };
    case "session_reminder": {
      const time = row.session_starts_at
        ? new Date(row.session_starts_at).toLocaleTimeString("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" })
        : null;
      const when = time ? ` at ${time}` : " soon";
      const text = row.is_host ? `Your session ${session} starts${when}.` : `${session} starts${when}.`;
      return { ...base, kind: "reminder", text, href: sessionHref };
    }
    case "connection_request_received":
      return { ...base, kind: "request", text: `${actor} sent you a friend request.`, href: "/app/connections" };
    case "connection_request_accepted":
      return {
        ...base,
        kind: "approved",
        text: `${actor} accepted your friend request.`,
        href: row.actor_public_id ? `/app/students/${row.actor_public_id}` : "/app/connections",
      };
    case "resource_approved":
      return { ...base, kind: "approved", text: `Your resource ${quote(row.resource_title)} was approved.`, href: "/app/resources" };
    case "resource_rejected":
      return { ...base, kind: "declined", text: `Your resource ${quote(row.resource_title)} was not approved.`, href: "/app/resources" };
    case "rating_received":
      return {
        ...base,
        kind: "rating",
        text: row.rating_value ? `${actor} rated you ${row.rating_value}★.` : `${actor} rated you.`,
        href: "/app/profile",
      };
    case "verification_approved":
      return { ...base, kind: "approved", text: "Your registration was approved. Welcome to Tanawar!", href: "/app" };
    case "verification_rejected":
      return { ...base, kind: "declined", text: "Your registration was not approved." };
    case "account_warning":
      return { ...base, kind: "info", text: "You received a warning from the moderators. Please review the community rules.", href: "/app/help" };
    default:
      return { ...base, kind: "info", text: "You have a new notification." };
  }
}

export async function listNotifications(userId, limit = NOTIFICATIONS_LIMIT) {
  const { rows } = await query(
    `select n.id, n.type, n.read_at, n.created_at, n.join_request_id,
            a.full_name  as actor_name,
            a.public_id  as actor_public_id,
            s.title      as session_title,
            s.public_id  as session_public_id,
            s.starts_at  as session_starts_at,
            (s.host_id = n.recipient_id) as is_host,
            jr.status    as request_status,
            r.title      as resource_title,
            sr.value     as rating_value
       from notifications n
       left join users a            on a.id = n.actor_id
       left join study_sessions s   on s.id = n.session_id
       left join join_requests jr   on jr.id = n.join_request_id
       left join resources r        on r.id = n.resource_id
       left join student_ratings sr on n.type = 'rating_received' and sr.rater_id = n.actor_id and sr.rated_id = n.recipient_id
      where n.recipient_id = $1
      order by n.id desc
      limit $2`,
    [userId, limit],
  );
  return rows.map(toNotification);
}

/** GET /notifications → newest first, at most NOTIFICATIONS_LIMIT. */
notificationsRouter.get("/", async (req, res) => {
  res.json(await listNotifications(req.user.id));
});

/** POST /notifications/read-all → 204. Must come before /:id/read. */
notificationsRouter.post("/read-all", async (req, res) => {
  await query(`update notifications set read_at = now() where recipient_id = $1 and read_at is null`, [req.user.id]);
  res.status(204).end();
});

/** POST /notifications/:id/read → 204. Someone else's (or unknown) notification → 404. Already read → 204. */
notificationsRouter.post("/:id/read", async (req, res) => {
  const found =
    /^\d{1,18}$/.test(req.params.id) &&
    (
      await query(
        `update notifications set read_at = coalesce(read_at, now()) where id = $1 and recipient_id = $2 returning id`,
        [req.params.id, req.user.id],
      )
    ).rowCount > 0;
  if (!found) throw new HttpError(404, "NOTIFICATION_NOT_FOUND", "This notification doesn’t exist.");
  res.status(204).end();
});
