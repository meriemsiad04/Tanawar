/**
 * Account & security (Settings → Account, Privacy & Security). Contract: header of src/services/accountService.js
 * and docs/settings.md. Full paths, so the router is mounted once on /api.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { config } from "../config.js";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { publicUser } from "../auth/users.js";
import { EMAIL_PATTERN, passwordProblem, text } from "../auth/validate.js";
import { buildExport } from "./dataExport.js";
import { startEmailChange } from "./emailChange.js";
import { confirmIdentity } from "./identity.js";

const BCRYPT_ROUNDS = 12;

export const accountRouter = Router();

/** Per signed-in user: someone holding a stolen token can't try many passwords. */
const perUser = (max, windowMinutes = 15) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.user.id}`,
    handler: (req, res) => res.status(429).json({ code: "RATE_LIMITED", message: "Too many attempts. Please wait a moment." }),
  });

/** /students/me/*: approved students only, like the rest of /students. */
const student = [
  requireAuth,
  requireVerified,
  (req, res, next) => {
    if (req.user.role !== "student") throw new HttpError(403, "STUDENTS_ONLY", "This is for students only.");
    next();
  },
];

const fieldError = (fields) => new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

/**
 * PUT /auth/me/password { currentPassword, newPassword } → 204
 * Same rules as sign-up. Every OTHER device is signed out; this one stays signed in.
 */
accountRouter.put("/auth/me/password", requireAuth, perUser(10), async (req, res) => {
  if (!req.user.password_hash)
    throw new HttpError(409, "GOOGLE_ACCOUNT", "You sign in with Google, so there is no password to change.");
  const currentPassword = text(req.body?.currentPassword);
  const newPassword = text(req.body?.newPassword);

  const problem = passwordProblem(newPassword);
  if (problem) throw fieldError({ newPassword: problem });
  await confirmIdentity(req, currentPassword);
  if (newPassword === currentPassword) throw fieldError({ newPassword: "Choose a password you haven’t used here." });

  await query("update users set password_hash = $2 where id = $1", [req.user.id, await bcrypt.hash(newPassword, BCRYPT_ROUNDS)]);
  await query(
    "update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null and token_hash <> $2",
    [req.user.id, req.tokenHash],
  );
  res.status(204).end();
});

/**
 * PUT /auth/me/email { email, currentPassword } → the user, with pendingEmail.
 * The address changes only once the link sent to the new one is opened (POST /auth/verify-email).
 */
accountRouter.put("/auth/me/email", requireAuth, perUser(10), async (req, res) => {
  if (!req.user.password_hash)
    throw new HttpError(409, "GOOGLE_ACCOUNT", "Your email comes from your Google account, so it can’t be changed here.");
  const email = text(req.body?.email).trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email) || email.length > 254) throw fieldError({ email: "Enter a valid email address." });
  if (email === req.user.email) throw fieldError({ email: "This is already your email address." });
  await confirmIdentity(req, req.body?.currentPassword);

  // Checked again when the link is opened (confirm_email_change), in case someone takes it meanwhile.
  const taken = await queryOne("select 1 from users where email = $1 and deleted_at is null", [email]);
  if (taken) throw new HttpError(409, "EMAIL_TAKEN", "Another account already uses this email.");

  try {
    await startEmailChange(req.user, email);
  } catch (err) {
    console.error("Email change e-mail not sent:", err.message);
    throw new HttpError(503, "EMAIL_NOT_SENT", "We couldn't send the confirmation email. Please try again later.");
  }
  res.json({ ...publicUser(req.user), pendingEmail: email });
});

/**
 * GET /auth/sessions → [{ id, device, browser, os, location, lastActiveAt, createdAt, current }]
 * One entry per signed-in device (refresh_tokens), most recently used first.
 */
accountRouter.get("/auth/sessions", requireAuth, async (req, res) => {
  const { rows } = await query(
    `select id, device, browser, os, location, last_used_at, created_at, token_hash = $2 as current
       from refresh_tokens
      where user_id = $1 and revoked_at is null and expires_at > now()
      order by token_hash = $2 desc, last_used_at desc`,
    [req.user.id, req.tokenHash],
  );
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      device: r.device ?? "desktop",
      browser: r.browser ?? "Browser",
      os: r.os ?? "Unknown OS",
      location: r.location,
      lastActiveAt: r.last_used_at.toISOString(),
      createdAt: r.created_at.toISOString(),
      current: r.current,
    })),
  );
});

/** DELETE /auth/sessions/:id → 204: signs that device out. Only the user's own devices; unknown id → 404. */
accountRouter.delete("/auth/sessions/:id", requireAuth, async (req, res) => {
  const revoked =
    /^\d{1,18}$/.test(req.params.id) &&
    (await queryOne(
      "update refresh_tokens set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null returning id",
      [req.params.id, req.user.id],
    ));
  if (!revoked) throw new HttpError(404, "DEVICE_NOT_FOUND", "This device is already signed out.");
  res.status(204).end();
});

/** GET /students/me/export → a JSON file with everything stored about the student (see dataExport.js). */
accountRouter.get("/students/me/export", student, perUser(5, 60), async (req, res) => {
  const data = await buildExport(req.user);
  res.attachment(`tanawar-data-${data.exportedAt.slice(0, 10)}.json`);
  res.type("application/json").send(JSON.stringify(data, null, 2));
});

/**
 * POST /students/me/deactivate { currentPassword?, confirm: true } → 204
 * Hides the student and signs out every device (deactivate_account()); signing in again reactivates the account.
 */
accountRouter.post("/students/me/deactivate", student, perUser(10), async (req, res) => {
  if (req.body?.confirm !== true) throw fieldError({ confirm: "Confirm that you want to deactivate your account." });
  await confirmIdentity(req, req.body?.currentPassword);
  await query("select deactivate_account($1)", [req.user.id]);
  res.status(204).end();
});

const DELETE_CONFIRMATION = "DELETE";

/** Removes a stored file (verification document or photo) by its storage key. Only keys under our own folders. */
async function removeStoredFile(key) {
  if (typeof key !== "string" || !/^(verification|avatars)\//.test(key) || key.includes("..")) return;
  await rm(path.join(config.uploadDir, key), { force: true }).catch((err) => console.error("File not removed:", key, err.message));
}

/**
 * DELETE /students/me { currentPassword?, confirm: "DELETE" } → 204. Permanent.
 * delete_account() cancels the student's upcoming sessions (participants are notified), signs out every device,
 * erases their personal data and anonymizes the account row; then their stored files are deleted from disk.
 */
accountRouter.delete("/students/me", student, perUser(10), async (req, res) => {
  if (req.body?.confirm !== DELETE_CONFIRMATION) throw fieldError({ confirm: `Type ${DELETE_CONFIRMATION} to confirm.` });
  await confirmIdentity(req, req.body?.currentPassword);
  const { rows } = await query("select delete_account($1) as storage_key", [req.user.id]);
  await Promise.all(rows.map((r) => removeStoredFile(r.storage_key)));
  res.status(204).end();
});
