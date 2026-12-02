/**
 * "Confirm your e-mail" links. The link holds a random token; the database keeps only its SHA-256 hash.
 * It works once and for 30 minutes, and a new link cancels the previous one.
 */
import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { query } from "../db.js";
import { mailer } from "../mail.js";
import { hashToken } from "./sessions.js";

/**
 * Creates a link and e-mails it. `user` is { id, email }. Returns the sending promise inside an
 * object, so the caller chooses whether to wait for the mail server.
 */
export async function sendVerificationEmail(user) {
  const token = randomBytes(32).toString("base64url");
  await query(
    "update auth_tokens set used_at = now() where user_id = $1 and purpose = 'email_verification' and used_at is null",
    [user.id],
  );
  await query(
    `insert into auth_tokens (user_id, purpose, token_hash, expires_at)
     values ($1, 'email_verification', $2, now() + interval '30 minutes')`,
    [user.id, hashToken(token)],
  );
  // After "#", the token is never sent to a web server, so it stays out of access logs.
  const link = `${config.appUrl}/verify-email#token=${token}`;
  return {
    sent: mailer.send({
      to: user.email,
      subject: "Confirm your TANAWAR email",
      text: `Welcome to TANAWAR.\n\nConfirm your email address (the link works for 30 minutes):\n${link}\n\nIf you didn't create this account, ignore this message.`,
    }),
  };
}
