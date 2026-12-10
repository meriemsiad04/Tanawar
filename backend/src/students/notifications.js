/**
 * /notifications: the signed-in student's notifications (bell badge, preview pop-up, Notifications page).
 * Contract: header of src/services/notificationsService.js (frontend):
 *   GET  /notifications           → [{ id, kind, text, createdAt (ISO), read, href?, request?: { id, status } }]  newest first
 *   POST /notifications/:id/read  → 204
 *   POST /notifications/read-all  → 204
 *
 * The database stores references (type + ids), never text (db/README.md), and creates the rows itself:
 * join requests, approvals, cancellations, ratings, friend requests... (db/migrations/002_functions.sql).
 * It also skips the ones the student turned off in their settings. Here we only read them and write the text,
 * in English, French or Arabic: the frontend sends the student's language as Accept-Language.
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

/** The languages a student can pick (Settings → Language). The frontend sends its current one as Accept-Language. */
export const LANGUAGES = ["en", "fr", "ar"];
export const languageOf = (header) => {
  const code = String(header ?? "").trim().slice(0, 2).toLowerCase();
  return LANGUAGES.includes(code) ? code : "en";
};

/** Notification texts per language. {actor} {session} {resource} {time} {value} are filled in by toNotification. */
const TEXTS = {
  en: {
    aSession: "a session",
    someone: "Someone",
    quote: (t) => `“${t}”`,
    requestReceived: "{actor} asked to join your session {session}.",
    requestCancelled: "{actor} asked to join your session {session}, then cancelled the request.",
    requestAccepted: "{actor} approved your request to join {session}.",
    requestRejected: "{actor} declined your request to join {session}.",
    sessionApproved: "Your session {session} was approved.",
    sessionRejected: "Your session {session} was not approved.",
    sessionCancelled: "{actor} cancelled the session {session}.",
    reminderAt: "{session} starts at {time}.",
    hostReminderAt: "Your session {session} starts at {time}.",
    hostReminderSoon: "Your session {session} starts soon.",
    reminderSoon: "{session} starts soon.",
    friendRequest: "{actor} sent you a friend request.",
    friendAccepted: "{actor} accepted your friend request.",
    resourceApproved: "Your resource {resource} was approved.",
    resourceRejected: "Your resource {resource} was not approved.",
    ratedValue: "{actor} rated you {value}★.",
    rated: "{actor} rated you.",
    verificationApproved: "Your registration was approved. Welcome to Tanawar!",
    verificationRejected: "Your registration was not approved.",
    warning: "You received a warning from the moderators. Please review the community rules.",
    other: "You have a new notification.",
  },
  fr: {
    aSession: "une séance",
    someone: "Quelqu'un",
    quote: (t) => `« ${t} »`,
    requestReceived: "{actor} demande à rejoindre votre séance {session}.",
    requestCancelled: "{actor} a demandé à rejoindre votre séance {session}, puis a annulé sa demande.",
    requestAccepted: "{actor} a accepté votre demande pour rejoindre {session}.",
    requestRejected: "{actor} a refusé votre demande pour rejoindre {session}.",
    sessionApproved: "Votre séance {session} a été validée.",
    sessionRejected: "Votre séance {session} n'a pas été validée.",
    sessionCancelled: "{actor} a annulé la séance {session}.",
    reminderAt: "{session} commence à {time}.",
    hostReminderAt: "Votre séance {session} commence à {time}.",
    hostReminderSoon: "Votre séance {session} commence bientôt.",
    reminderSoon: "{session} commence bientôt.",
    friendRequest: "{actor} vous a envoyé une demande d'ami.",
    friendAccepted: "{actor} a accepté votre demande d'ami.",
    resourceApproved: "Votre ressource {resource} a été validée.",
    resourceRejected: "Votre ressource {resource} n'a pas été validée.",
    ratedValue: "{actor} vous a donné {value}★.",
    rated: "{actor} vous a noté.",
    verificationApproved: "Votre inscription a été validée. Bienvenue sur Tanawar !",
    verificationRejected: "Votre inscription n'a pas été validée.",
    warning: "Vous avez reçu un avertissement des modérateurs. Merci de relire les règles de la communauté.",
    other: "Vous avez une nouvelle notification.",
  },
  ar: {
    aSession: "جلسة",
    someone: "شخص ما",
    quote: (t) => `«${t}»`,
    requestReceived: "طلب {actor} الانضمام إلى جلستك {session}.",
    requestCancelled: "طلب {actor} الانضمام إلى جلستك {session}، ثم ألغى الطلب.",
    requestAccepted: "قبل {actor} طلب انضمامك إلى {session}.",
    requestRejected: "رفض {actor} طلب انضمامك إلى {session}.",
    sessionApproved: "تمت الموافقة على جلستك {session}.",
    sessionRejected: "لم تتم الموافقة على جلستك {session}.",
    sessionCancelled: "ألغى {actor} الجلسة {session}.",
    reminderAt: "تبدأ {session} على الساعة {time}.",
    hostReminderAt: "تبدأ جلستك {session} على الساعة {time}.",
    hostReminderSoon: "تبدأ جلستك {session} قريبًا.",
    reminderSoon: "تبدأ {session} قريبًا.",
    friendRequest: "أرسل إليك {actor} طلب صداقة.",
    friendAccepted: "قبل {actor} طلب صداقتك.",
    resourceApproved: "تمت الموافقة على موردك {resource}.",
    resourceRejected: "لم تتم الموافقة على موردك {resource}.",
    ratedValue: "قيّمك {actor} بـ {value}★.",
    rated: "قيّمك {actor}.",
    verificationApproved: "تمت الموافقة على تسجيلك. مرحبًا بك في Tanawar!",
    verificationRejected: "لم تتم الموافقة على تسجيلك.",
    warning: "تلقيت تحذيرًا من المراقبين. يرجى مراجعة قواعد المجتمع.",
    other: "لديك إشعار جديد.",
  },
};

/** One database row → what the frontend shows, written in `lang` (en, fr or ar). */
export function toNotification(row, lang = "en") {
  const T = TEXTS[lang] ?? TEXTS.en;
  const vars = {
    actor: row.actor_name ?? T.someone,
    session: T.quote(row.session_title ?? T.aSession),
    resource: T.quote(row.resource_title ?? ""),
    value: row.rating_value,
  };
  const say = (key, more) => T[key].replace(/\{(\w+)\}/g, (m, k) => String({ ...vars, ...more }[k] ?? m));
  const sessionHref = row.session_public_id ? `/app/classroom/${row.session_public_id}` : "/app/bookings";
  const base = { id: String(row.id), createdAt: new Date(row.created_at).toISOString(), read: row.read_at !== null };

  switch (row.type) {
    case "join_request_received": {
      const status = REQUEST_STATUS[row.request_status];
      return {
        ...base,
        kind: "request",
        text: say(status ? "requestReceived" : "requestCancelled"),
        href: sessionHref,
        ...(status && { request: { id: String(row.join_request_id), status } }),
      };
    }
    case "join_request_accepted":
      return { ...base, kind: "approved", text: say("requestAccepted"), href: sessionHref };
    case "join_request_rejected":
      return { ...base, kind: "declined", text: say("requestRejected"), href: "/app/sessions" };
    case "session_approved":
      return { ...base, kind: "approved", text: say("sessionApproved"), href: sessionHref };
    case "session_rejected":
      return { ...base, kind: "declined", text: say("sessionRejected"), href: "/app/bookings" };
    case "session_cancelled":
      return { ...base, kind: "declined", text: say("sessionCancelled"), href: "/app/sessions" };
    case "session_reminder": {
      const time = row.session_starts_at
        ? new Date(row.session_starts_at).toLocaleTimeString("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" })
        : null;
      const key = (row.is_host ? "hostReminder" : "reminder") + (time ? "At" : "Soon");
      return { ...base, kind: "reminder", text: say(key, { time }), href: sessionHref };
    }
    case "connection_request_received":
      return { ...base, kind: "request", text: say("friendRequest"), href: "/app/connections" };
    case "connection_request_accepted":
      return {
        ...base,
        kind: "approved",
        text: say("friendAccepted"),
        href: row.actor_public_id ? `/app/students/${row.actor_public_id}` : "/app/connections",
      };
    case "resource_approved":
      return { ...base, kind: "approved", text: say("resourceApproved"), href: "/app/resources" };
    case "resource_rejected":
      return { ...base, kind: "declined", text: say("resourceRejected"), href: "/app/resources" };
    case "rating_received":
      return { ...base, kind: "rating", text: say(row.rating_value ? "ratedValue" : "rated"), href: "/app/profile" };
    case "verification_approved":
      return { ...base, kind: "approved", text: say("verificationApproved"), href: "/app" };
    case "verification_rejected":
      return { ...base, kind: "declined", text: say("verificationRejected") };
    case "account_warning":
      return { ...base, kind: "info", text: say("warning"), href: "/app/help" };
    default:
      return { ...base, kind: "info", text: say("other") };
  }
}

export async function listNotifications(userId, limit = NOTIFICATIONS_LIMIT, lang = "en") {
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
  return rows.map((row) => toNotification(row, lang));
}

/** GET /notifications → newest first, at most NOTIFICATIONS_LIMIT, in the language of the Accept-Language header. */
notificationsRouter.get("/", async (req, res) => {
  res.json(await listNotifications(req.user.id, NOTIFICATIONS_LIMIT, languageOf(req.get("Accept-Language"))));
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
