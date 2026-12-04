/**
 * Account & security (Settings → Account, Privacy & Security). Contract: header of src/services/accountService.js
 * and docs/settings.md. Full paths, so the router is mounted once on /api.
 */
import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { query } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth } from "../auth/middleware.js";
import { passwordProblem, text } from "../auth/validate.js";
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
