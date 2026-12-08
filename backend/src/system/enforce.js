/**
 * Applies the platform settings to requests before they reach the feature routers, so those routers don't need
 * to change. Runs on every /api request; the settings are cached for a few seconds (settings.js).
 *
 *   maintenanceMode      students get 503 MAINTENANCE { maintenanceMessage, supportEmail }; operators keep access
 *   registrationOpen     POST /auth/register → 403 REGISTRATION_CLOSED
 *   instantSessions      creating an instant session → 403 INSTANT_SESSIONS_DISABLED
 *   maxSeats / maxDurationMin   creating or editing a session above the cap → 422 { fields: { seats | duration } }
 *   studyRoomsEnabled    any write under /study-rooms → 403 STUDY_ROOMS_DISABLED (reading history still works)
 *
 * If the settings can't be read (migration 007 missing), the request goes through without these checks.
 *
 * Applied elsewhere already: scheduledNeedApproval (src/sessions), maxRoomsPerDay, maxResourceMb,
 * resourcesNeedReview (their features read platform_settings). Not applied yet, because the sign-up upload is
 * parsed inside src/auth/routes.js: googleSignUp, acceptedDocuments, maxDocumentMb, maxVerificationAttempts.
 */
import { queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { hashToken } from "../auth/sessions.js";
import { platformSettings } from "./settings.js";

/** Reachable during maintenance by anyone, so operators can sign in and invitations can be accepted. */
const ALWAYS_OPEN = [/^\/auth\/(login|logout|logout-all)$/, /^\/operator-invitations\//, /^\/platform\//];

async function isOperator(req) {
  const token = /^Bearer (\S+)$/.exec(req.get("authorization") ?? "")?.[1];
  if (!token) return false;
  const row = await queryOne(
    `select u.role from refresh_tokens t join users u on u.id = t.user_id
      where t.token_hash = $1 and t.revoked_at is null and t.expires_at > now() and u.deleted_at is null`,
    [hashToken(token)],
  );
  return row?.role === "admin";
}

const tooBig = (field, message) => new HttpError(422, "VALIDATION_ERROR", message, { fields: { [field]: message } });

function checkSessionLimits(body, s, creating) {
  if (creating && body?.type === "instant" && !s.instantSessions) {
    throw new HttpError(403, "INSTANT_SESSIONS_DISABLED", "Instant sessions are turned off for now. Schedule the session instead.");
  }
  const seats = Number(body?.seats);
  const raw = body?.duration ?? body?.durationMin;
  const minutes = Number(raw);
  if (raw != null && Number.isFinite(minutes) && minutes > s.maxDurationMin) {
    throw tooBig("duration", `At most ${s.maxDurationMin} minutes.`);
  }
  if (body?.seats != null && Number.isFinite(seats) && seats > s.maxSeats) throw tooBig("seats", `At most ${s.maxSeats} seats.`);
}

let warned = false;

export async function platformGuards(req, res, next) {
  let s;
  try {
    s = await platformSettings();
  } catch (err) {
    // Most likely migration 007_platform_settings.sql is not applied: keep the API up, without these rules.
    if (!warned) console.error("Platform settings unavailable, rules not applied:", err.message);
    warned = true;
    return next();
  }
  warned = false;
  const path = req.path;

  if (s.maintenanceMode && !ALWAYS_OPEN.some((p) => p.test(path)) && !(await isOperator(req))) {
    throw new HttpError(503, "MAINTENANCE", s.maintenanceMessage, {
      maintenanceMessage: s.maintenanceMessage,
      supportEmail: s.supportEmail || null,
    });
  }
  if (req.method === "POST" && path === "/auth/register" && !s.registrationOpen) {
    throw new HttpError(403, "REGISTRATION_CLOSED", "Registrations are closed for now.", { supportEmail: s.supportEmail || null });
  }
  if (req.method === "POST" && path === "/sessions") checkSessionLimits(req.body, s, true);
  if (req.method === "PATCH" && /^\/sessions\/[^/]+$/.test(path)) checkSessionLimits(req.body, s, false);
  if (!s.studyRoomsEnabled && /^\/study-rooms(\/|$)/.test(path) && req.method !== "GET") {
    throw new HttpError(403, "STUDY_ROOMS_DISABLED", "Study With Me is turned off for now.");
  }
  next();
}
