/**
 * "Is it really you?" before a sensitive account change (email, password, deactivate, delete).
 * Password accounts type their current password. Google accounts have none, so they must have
 * signed in recently on this device instead (docs/settings.md).
 */
import bcrypt from "bcryptjs";
import { queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { text } from "../auth/validate.js";

const RECENT_SIGN_IN_MINUTES = 10;

export const wrongPassword = () => new HttpError(401, "WRONG_PASSWORD", "Your current password is incorrect.");

/** Throws unless `currentPassword` is right (password accounts) or this device signed in recently (Google accounts). */
export async function confirmIdentity(req, currentPassword) {
  if (req.user.password_hash) {
    const ok = await bcrypt.compare(text(currentPassword), req.user.password_hash);
    if (!ok) throw wrongPassword();
    return;
  }
  const recent = await queryOne(
    `select 1 from refresh_tokens
      where token_hash = $1 and created_at > now() - make_interval(mins => $2)`,
    [req.tokenHash, RECENT_SIGN_IN_MINUTES],
  );
  if (!recent)
    throw new HttpError(403, "REAUTH_REQUIRED", "For your security, sign out and sign in again with Google, then retry.");
}
