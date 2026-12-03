/** Google sign-in: verify Google's ID token, and carry a new student to the sign-up form with our own signed token. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { config } from "../config.js";
import { HttpError } from "../http.js";

const client = new OAuth2Client();
const REGISTRATION_TTL_MS = 30 * 60 * 1000;

function assertConfigured() {
  if (!config.googleClientId || !config.appSecret) {
    throw new HttpError(503, "GOOGLE_NOT_CONFIGURED", "Google sign-in isn't available yet.");
  }
}

/** Returns { sub, email, fullName } for a genuine token issued to our app. */
export async function verifyGoogleToken(idToken) {
  assertConfigured();
  const invalid = new HttpError(401, "GOOGLE_INVALID", "Google sign-in failed. Please try again.");
  let payload;
  try {
    // Checks the signature, audience, issuer and expiry.
    payload = (await client.verifyIdToken({ idToken, audience: config.googleClientId })).getPayload();
  } catch {
    throw invalid;
  }
  if (!payload?.sub || !payload.email || !payload.email_verified) throw invalid;
  return { sub: payload.sub, email: payload.email.toLowerCase(), fullName: payload.name ?? "" };
}

const sign = (data) => createHmac("sha256", config.appSecret).update(data).digest("base64url");

export function createRegistrationToken({ sub, email }) {
  assertConfigured();
  const data = Buffer.from(JSON.stringify({ sub, email, exp: Date.now() + REGISTRATION_TTL_MS })).toString("base64url");
  return `${data}.${sign(data)}`;
}

export function readRegistrationToken(token) {
  assertConfigured();
  const expired = new HttpError(401, "REGISTRATION_TOKEN_EXPIRED", "Your Google sign-up expired. Continue with Google again.");
  const [data, signature] = String(token ?? "").split(".");
  if (!data || !signature) throw expired;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(data));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw expired;
  const payload = JSON.parse(Buffer.from(data, "base64url").toString());
  if (payload.exp < Date.now()) throw expired;
  return payload;
}
