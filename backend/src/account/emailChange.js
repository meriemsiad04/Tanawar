/**
 * Changing the e-mail address. Nothing changes until the student opens the link sent to the NEW address
 * (proof they own it): same /verify-email page as sign-up, the token's purpose tells them apart.
 * The OLD address gets a notice, so a stolen session can't quietly move the account away.
 */
import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { query } from "../db.js";
import { mailer } from "../mail.js";
import { hashToken } from "../auth/sessions.js";

const LINK_HOURS = 24;

/** Creates the link (cancelling any earlier one) and e-mails both addresses. Returns the sending promise. */
export async function startEmailChange(user, newEmail) {
  const token = randomBytes(32).toString("base64url");
  await query(
    "update auth_tokens set used_at = now() where user_id = $1 and purpose = 'email_change' and used_at is null",
    [user.id],
  );
  await query(
    `insert into auth_tokens (user_id, purpose, token_hash, new_email, expires_at)
     values ($1, 'email_change', $2, $3, now() + make_interval(hours => $4))`,
    [user.id, hashToken(token), newEmail, LINK_HOURS],
  );
  const link = `${config.appUrl}/verify-email#token=${token}`;
  return Promise.all([
    mailer.send({
      to: newEmail,
      subject: "Confirm your new TANAWAR email",
      text: `Hello ${user.full_name},\n\nConfirm that this is your new TANAWAR email address (the link works for ${LINK_HOURS} hours):\n${link}\n\nIf you didn't ask for this, ignore this message: nothing will change.`,
    }),
    mailer.send({
      to: user.email,
      subject: "Your TANAWAR email is about to change",
      text: `Hello ${user.full_name},\n\nSomeone asked to change the email of your TANAWAR account to ${newEmail}. It changes only once that address is confirmed.\n\nIf it wasn't you, change your password now in Settings → Privacy & Security.`,
    }),
  ]);
}
