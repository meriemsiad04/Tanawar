/**
 * Forgot password.
 *
 *   POST /auth/forgot-password { identifier }       identifier = matricule or e-mail → 204, always
 *        If it matches an account that signs in with a password, a link is e-mailed:
 *        APP_URL/reset-password#token=…  (works once, for 30 minutes; a new link cancels the previous one).
 *        The answer is the same whether or not the account exists, so it can't be used to find accounts.
 *   POST /auth/reset-password { token, password }   → 204
 *        400 INVALID_TOKEN (unknown, used or expired link) · 422 VALIDATION_ERROR { fields: { password } }
 *        Every device of the account is signed out.
 *
 * Tokens live in auth_tokens (purpose 'password_reset'); the database keeps only their SHA-256 hash.
 */
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { config } from "../config.js";
import { queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { mailer } from "../mail.js";
import { hashToken } from "./sessions.js";
import { EMAIL_PATTERN, MATRICULE_PATTERN, passwordProblem, text } from "./validate.js";

const BCRYPT_ROUNDS = 12;
const LINK_MINUTES = 30;

export const passwordResetRouter = Router();

const limit = (max, keyGenerator) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ...(keyGenerator && { keyGenerator }),
    handler: (req, res) => res.status(429).json({ code: "RATE_LIMITED", message: "Too many attempts. Please wait a moment." }),
  });

// Per IP, and per account asked about (so nobody can flood one student's inbox).
const forgotByIp = limit(30);
const forgotByAccount = limit(3, (req) => `forgot:${text(req.body?.identifier).trim().toLowerCase().slice(0, 254)}`);

passwordResetRouter.post("/forgot-password", forgotByIp, forgotByAccount, async (req, res) => {
  const identifier = text(req.body?.identifier).trim().toLowerCase();
  if (!MATRICULE_PATTERN.test(identifier) && !EMAIL_PATTERN.test(identifier)) {
    throw new HttpError(422, "VALIDATION_ERROR", "Enter your matricule or your email address.", {
      fields: { identifier: "Enter your matricule or your email address." },
    });
  }

  const user = await queryOne(
    `select id, email, full_name from users
      where (matricule = $1 or email = $1) and deleted_at is null and password_hash is not null`,
    [identifier],
  );
  if (user) {
    const token = randomBytes(32).toString("base64url");
    await transaction(async (db) => {
      await db.query("update auth_tokens set used_at = now() where user_id = $1 and purpose = 'password_reset' and used_at is null", [user.id]);
      await db.query(
        `insert into auth_tokens (user_id, purpose, token_hash, expires_at)
         values ($1, 'password_reset', $2, now() + make_interval(mins => $3))`,
        [user.id, hashToken(token), LINK_MINUTES],
      );
    });
    // After "#", the token never reaches a web server, so it stays out of access logs.
    const link = `${config.appUrl}/reset-password#token=${token}`;
    // Not awaited: the answer must not depend on (or reveal) whether a mail was sent.
    mailer
      .send({
        to: user.email,
        subject: "Reset your TANAWAR password",
        text:
          `Hello ${user.full_name},\n\nSomeone (hopefully you) asked to reset your TANAWAR password.\n` +
          `Choose a new one here (the link works once, for ${LINK_MINUTES} minutes):\n${link}\n\n` +
          "If you didn't ask for this, ignore this message: your password stays the same.",
      })
      .catch((err) => console.error("Password reset e-mail not sent:", err.message));
  }
  res.status(204).end();
});

const resetByIp = limit(30);

passwordResetRouter.post("/reset-password", resetByIp, async (req, res) => {
  const token = text(req.body?.token);
  const password = text(req.body?.password);
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(422, "VALIDATION_ERROR", problem, { fields: { password: problem } });

  const invalid = () => new HttpError(400, "INVALID_TOKEN", "This link is invalid or has expired. Ask for a new one.");
  if (!token || token.length > 100) throw invalid();
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  await transaction(async (db) => {
    const row = (
      await db.query(
        `select t.id, t.user_id from auth_tokens t join users u on u.id = t.user_id
          where t.token_hash = $1 and t.purpose = 'password_reset' and t.used_at is null and t.expires_at > now()
            and u.deleted_at is null
          for update of t`,
        [hashToken(token)],
      )
    ).rows[0];
    if (!row) throw invalid();
    await db.query("update auth_tokens set used_at = now() where id = $1", [row.id]);
    await db.query("update users set password_hash = $2 where id = $1", [row.user_id, hash]);
    // A forgotten password may be a stolen one: sign out everywhere.
    await db.query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [row.user_id]);
  });
  res.status(204).end();
});
