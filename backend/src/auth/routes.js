/** /auth/*  Contract: docs/registration-verification.md and the header of src/services/authService.js. */
import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { removeDocument, storeDocument, uploadDocument } from "./documents.js";
import { createRegistrationToken, readRegistrationToken, verifyGoogleToken } from "./google.js";
import { requireAuth } from "./middleware.js";
import { createSession } from "./sessions.js";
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
  res.status(201).json(await signedIn(await findUser("u.id = $1", [userId]), req));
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

authRouter.get("/me", requireAuth, (req, res) => res.json(publicUser(req.user)));

authRouter.post("/logout", requireAuth, async (req, res) => {
  await query("update refresh_tokens set revoked_at = now() where token_hash = $1", [req.tokenHash]);
  res.status(204).end();
});

authRouter.post("/logout-all", requireAuth, async (req, res) => {
  await query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [req.user.id]);
  res.status(204).end();
});
