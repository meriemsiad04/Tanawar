/**
 * Platform settings (table platform_settings, one row).
 *
 *   GET   /admin/settings                 → { values, updatedAt, updatedBy }        every active operator
 *   PATCH /admin/settings { ...changed }  → same shape                             super admin only
 *         422 INVALID_SETTING { field } for an unknown key or a value out of range.
 *         One change-log entry per save, listing every changed field with display values.
 *   GET   /platform/status                → what the public and student screens need (maintenance, registration open,
 *                                           accepted documents, support e-mail, session and file limits)
 *
 * Keys, types and ranges are SETTINGS_SECTIONS in src/services/adminSystemService.js: keep both in step.
 */
import { Router } from "express";
import { pool, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAdmin, requireAuth, requireSuperAdmin } from "../auth/middleware.js";
import { audit } from "../admin/audit.js";
import { EMAIL } from "./common.js";

export const settingsRouter = Router();
export const platformRouter = Router();

const DOCUMENTS = { student_card: "Student card", enrollment_certificate: "Certificate of enrollment" };

/** key (as the frontend names it) → column and rule. */
export const FIELDS = {
  registrationOpen: { column: "registration_open", type: "toggle", label: "Open registrations" },
  googleSignUp: { column: "google_sign_up", type: "toggle", label: "Allow Google sign-up" },
  acceptedDocuments: { column: "accepted_documents", type: "multi", label: "Accepted proof of enrollment", options: DOCUMENTS },
  maxDocumentMb: { column: "max_document_mb", type: "number", label: "Maximum document size", unit: "MB", min: 1, max: 20 },
  maxVerificationAttempts: { column: "max_verification_attempts", type: "number", label: "Verification attempts", unit: "attempts", min: 1, max: 10 },
  scheduledNeedApproval: { column: "require_session_approval", type: "toggle", label: "Scheduled sessions need approval" },
  instantSessions: { column: "instant_sessions", type: "toggle", label: "Allow instant sessions" },
  maxSeats: { column: "max_seats", type: "number", label: "Maximum seats per session", unit: "seats", min: 1, max: 200 },
  maxDurationMin: { column: "max_duration_min", type: "number", label: "Maximum duration", unit: "min", min: 15, max: 480 },
  studyRoomsEnabled: { column: "study_rooms_enabled", type: "toggle", label: "Enable Study With Me" },
  maxRoomsPerDay: { column: "max_study_rooms_per_day", type: "number", label: "Rooms a student can open per day", unit: "rooms", min: 1, max: 10 },
  maxResourceMb: { column: "max_upload_size_mb", type: "number", label: "Maximum file size", unit: "MB", min: 1, max: 50 },
  resourcesNeedReview: { column: "require_resource_approval", type: "toggle", label: "Review resources before publishing" },
  maintenanceMode: { column: "maintenance_mode", type: "toggle", label: "Maintenance mode" },
  maintenanceMessage: { column: "maintenance_message", type: "text", label: "Maintenance message", maxLength: 200 },
  supportEmail: { column: "support_email", type: "email", label: "Support email" },
};

const KEYS = Object.keys(FIELDS);
// The column names come from FIELDS above, never from the request. enum[] is cast to text[] so pg parses it.
const SELECT = `select ${KEYS.map((k) =>
  `s.${FIELDS[k].column}${FIELDS[k].type === "multi" ? "::text[]" : ""} as "${k}"`).join(", ")},
  s.updated_at as "updatedAt", u.full_name as "updatedBy"
  from platform_settings s left join users u on u.id = s.updated_by`;

const shape = ({ updatedAt, updatedBy, ...values }) => ({ values, updatedAt: updatedAt.toISOString(), updatedBy: updatedBy ?? null });

export async function readSettings(db = pool) {
  return shape((await db.query(SELECT)).rows[0]);
}

/* A short cache for the checks that run on every request (src/system/enforce.js). */
let cached = null;
let cachedAt = 0;
const CACHE_MS = 5_000;

export async function platformSettings() {
  if (!cached || Date.now() - cachedAt > CACHE_MS) {
    cached = (await readSettings()).values;
    cachedAt = Date.now();
  }
  return cached;
}
export const forgetCachedSettings = () => (cached = null);

/* ───────────── validation ───────────── */

const invalid = (field, message) => new HttpError(422, "INVALID_SETTING", message, { field, fields: { [field]: message } });

function checkValue(key, value) {
  const f = FIELDS[key];
  if (!f) throw invalid(key, "Unknown setting.");
  switch (f.type) {
    case "toggle":
      if (typeof value !== "boolean") throw invalid(key, "On or off.");
      return value;
    case "number":
      if (!Number.isInteger(value) || value < f.min || value > f.max) throw invalid(key, `Between ${f.min} and ${f.max}.`);
      return value;
    case "multi": {
      const list = Array.isArray(value) ? [...new Set(value)] : [];
      if (!list.length || list.some((v) => !(v in f.options))) throw invalid(key, "Keep at least one.");
      return Object.keys(f.options).filter((v) => list.includes(v)); // a stable order, so "same" compares equal
    }
    case "text":
      if (typeof value !== "string" || value.trim().length > f.maxLength) throw invalid(key, `${f.maxLength} characters at most.`);
      return value.trim();
    case "email": {
      const email = typeof value === "string" ? value.trim().toLowerCase() : null;
      if (email === null || (email && (!EMAIL.test(email) || email.length > 254))) throw invalid(key, "Enter a valid email address.");
      return email;
    }
  }
}

/** Display value for the change log: same wording as formatSettingValue() in the frontend. */
export function formatValue(key, value) {
  const f = FIELDS[key];
  if (value == null || value === "") return "empty";
  if (f.type === "toggle") return value ? "On" : "Off";
  if (f.type === "number") return `${value} ${f.unit}`;
  if (f.type === "multi") return value.map((v) => f.options[v] ?? v).join(", ");
  return String(value);
}

/* ───────────── endpoints ───────────── */

settingsRouter.get("/", requireAuth, requireAdmin, async (req, res) => {
  res.json(await readSettings());
});

settingsRouter.patch("/", requireAuth, requireSuperAdmin, async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid("body", "Send the changed settings as an object.");
  const sent = Object.fromEntries(Object.entries(body).map(([key, value]) => [key, checkValue(key, value)]));

  const result = await transaction(async (db) => {
    await db.query("select 1 from platform_settings for update"); // two saves in a row are applied one after the other
    const before = (await readSettings(db)).values;
    const after = { ...before, ...sent };
    if (after.maintenanceMode && !after.maintenanceMessage.trim()) {
      throw invalid("maintenanceMessage", "Write the message students will see.");
    }
    const changed = KEYS.filter((k) => k in sent && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    if (!changed.length) return null;

    const params = changed.map((k) => after[k]);
    const sets = changed.map((k, i) => `${FIELDS[k].column} = $${i + 1}${FIELDS[k].type === "multi" ? "::document_type[]" : ""}`);
    await db.query(
      `update platform_settings set ${sets.join(", ")}, updated_by = $${params.length + 1}, updated_at = now()`,
      [...params, req.user.id],
    );
    await audit(db, req.user, {
      action: "settings_updated",
      category: "settings",
      changes: changed.map((k) => ({ field: k, label: FIELDS[k].label, from: formatValue(k, before[k]), to: formatValue(k, after[k]) })),
    });
    return readSettings(db);
  });

  forgetCachedSettings();
  res.json(result ?? (await readSettings()));
});

/** Public: lets the sign-in / sign-up screens show the maintenance message or "registrations are closed". */
platformRouter.get("/status", async (req, res) => {
  const s = await platformSettings();
  res.json({
    maintenanceMode: s.maintenanceMode,
    maintenanceMessage: s.maintenanceMode ? s.maintenanceMessage : null,
    registrationOpen: s.registrationOpen,
    googleSignUp: s.googleSignUp,
    acceptedDocuments: s.acceptedDocuments,
    maxDocumentMb: s.maxDocumentMb,
    supportEmail: s.supportEmail || null,
    // What the student forms check before sending (the server checks them again).
    instantSessions: s.instantSessions,
    maxSeats: s.maxSeats,
    maxDurationMin: s.maxDurationMin,
    maxResourceMb: s.maxResourceMb,
    studyRoomsEnabled: s.studyRoomsEnabled,
  });
});
