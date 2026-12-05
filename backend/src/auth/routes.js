/** /auth/*  Contract: docs/registration-verification.md and the header of src/services/authService.js. */
import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { sendVerificationEmail } from "./emailVerification.js";
import { removeDocument, storeDocument, uploadDocument } from "./documents.js";
import { createRegistrationToken, readRegistrationToken, verifyGoogleToken } from "./google.js";
import { requireAuth } from "./middleware.js";
import { createSession, hashToken } from "./sessions.js";
import { assertNotBlocked, findUser, publicUser } from "./users.js";
import { MATRICULE_PATTERN, text, validateRegistration } from "./validate.js";

const BCRYPT_ROUNDS = 12;
// Compared against when the matricule doesn't exist, so both cases take the same time.
const DUMMY_HASH = bcrypt.hashSync("no-such-account", BCRYPT_ROUNDS);

const limit = (max, options) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ code: "RATE_LIMITED", message: "Too many attempts. Please wait a moment." }),
    ...options,
  });

/** The answer to every successful sign-in. Signing in also reactivates a self-deactivated account. */
async function signedIn(user, req) {
  assertNotBlocked(user);
  await query(
    `update users set last_login_at = now(), status = case when status = 'deactivated' then 'active' else status end
      where id = $1`,
    [user.id],
  );
  return { token: await createSession(user.id, req), user: publicUser(user) };
}

export const authRouter = Router();

// Two limits: many students share one campus IP, so the strict one is per matricule.
const loginByIp = limit(100, { skipSuccessfulRequests: true });
const loginByAccount = limit(10, { skipSuccessfulRequests: true, keyGenerator: (req) => text(req.body?.matricule).slice(0, 20) });

authRouter.post("/login", loginByIp, loginByAccount, async (req, res) => {
  const matricule = text(req.body?.matricule).trim();
  const password = text(req.body?.password);
  const user = MATRICULE_PATTERN.test(matricule) ? await findUser("u.matricule = $1", [matricule]) : null;
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  // One message for "no such matricule" and "wrong password": don't reveal who has an account.
  if (!user?.password_hash || !ok) throw new HttpError(401, "INVALID_CREDENTIALS", "Incorrect matricule or password.");
  res.json(await signedIn(user, req));
});

authRouter.post("/register", limit(20), uploadDocument, async (req, res) => {
  const body = req.body ?? {};
  const input = validateRegistration(body);
  // For Google, the identity comes from the token we signed, never from the form.
  const google = input.method === "google" ? readRegistrationToken(body.registrationToken) : null;
  const passwordHash = google ? null : await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const document = await storeDocument(req.file);

  let userId;
  try {
    // One database function = one transaction: user, settings and verification submission, or nothing.
    ({ id: userId } = await queryOne(
      "select register_user($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) as id",
      [input.method, google?.email ?? input.email, passwordHash, google?.sub ?? null, input.fullName, input.matricule,
       input.documentType, document.storageKey, document.originalName, document.mimeType, document.size, document.sha256],
    ));
  } catch (err) {
    await removeDocument(document.storageKey); // no account, so don't keep their document
    throw err;
  }
  const user = await findUser("u.id = $1", [userId]);
  // Google already proved the address. The account exists now, so a mail problem must not fail
  // the sign-up (the student can ask for a new link); and don't wait for a slow mail server.
  if (!google) {
    try {
      const { sent } = await sendVerificationEmail(user);
      sent.catch((err) => console.error("Verification e-mail not sent:", err.message));
    } catch (err) {
      console.error("Verification e-mail not created:", err.message);
    }
  }
  res.status(201).json(await signedIn(user, req));
});

authRouter.post("/google", limit(100), async (req, res) => {
  const google = await verifyGoogleToken(text(req.body?.idToken));
  const user = await findUser("u.google_sub = $1", [google.sub]);
  if (user) return res.json(await signedIn(user, req));
  res.json({
    registrationRequired: true,
    registrationToken: createRegistrationToken(google),
    profile: { email: google.email, fullName: google.fullName },
  });
});

// No sign-in needed: the link is often opened on another device. Holding the token is the proof.
authRouter.post("/verify-email", limit(30), async (req, res) => {
  await query("select verify_email($1)", [hashToken(text(req.body?.token))]);
  res.status(204).end();
});

authRouter.post("/resend-verification", requireAuth, limit(5, { keyGenerator: (req) => String(req.user.id) }), async (req, res) => {
  if (req.user.email_verified_at) throw new HttpError(409, "ALREADY_VERIFIED", "Your email is already confirmed.");
  const { sent } = await sendVerificationEmail(req.user);
  try {
    await sent;
  } catch (err) {
    console.error("Verification e-mail not sent:", err.message);
    throw new HttpError(503, "EMAIL_NOT_SENT", "We couldn't send the email. Please try again later.");
  }
  res.status(204).end();
});

authRouter.get("/me", requireAuth, (req, res) => res.json(publicUser(req.user)));

/** Change password and revoke other devices. */
authRouter.put("/me/password", requireAuth, async (req, res) => {
  const currentPassword =
    typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
  const newPassword =
    typeof req.body?.newPassword === "string" ? req.body.newPassword : "";

  if (!req.user.password_hash) {
    throw new HttpError(409, "PASSWORD_NOT_SET",
      "This account does not have a password. Use your Google account.");
  }

  const fields = {};

  if (!currentPassword) {
    fields.currentPassword = "Enter your current password.";
  }

  if (newPassword.length < 8) {
    fields.newPassword = "Use at least 8 characters.";
  } else if (Buffer.byteLength(newPassword) > 72) {
    fields.newPassword = "Use at most 72 characters.";
  } else if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
    fields.newPassword = "Use at least one letter and one number.";
  }

  if (Object.keys(fields).length) {
    throw new HttpError(422, "VALIDATION_ERROR",
      "Some fields need your attention.", { fields });
  }

  const matches = await bcrypt.compare(currentPassword, req.user.password_hash);

  if (!matches) {
    throw new HttpError(401, "WRONG_PASSWORD",
      "Your current password is incorrect.");
  }

  const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

  const updated = await query(
    `update users
        set password_hash = $1
      where id = $2 and password_hash = $3
      returning id`,
    [newHash, req.user.id, req.user.password_hash],
  );

  if (!updated.rows.length) {
    throw new HttpError(409, "PASSWORD_CHANGED",
      "Your password has changed. Please sign in again.");
  }

  await query(
    `update refresh_tokens
        set revoked_at = now()
      where user_id = $1
        and token_hash <> $2
        and revoked_at is null`,
    [req.user.id, req.tokenHash],
  );

  res.status(204).end();
});

authRouter.post("/logout", requireAuth, async (req, res) => {
  await query("update refresh_tokens set revoked_at = now() where token_hash = $1", [req.tokenHash]);
  res.status(204).end();
});

authRouter.post("/logout-all", requireAuth, async (req, res) => {
  await query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [req.user.id]);
  res.status(204).end();
});
