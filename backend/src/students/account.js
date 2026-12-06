/**
 * Deleting a student account, by the student (DELETE /students/me) or by an admin (DELETE /admin/students/:id).
 * A deleted account frees its matricule and e-mail, so the person can register again. A suspended or banned
 * account can't be deleted: it has to keep them, or deleting would be a way around the block.
 */
import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { removeDocument } from "../auth/documents.js";
import { requireAuth } from "../auth/middleware.js";
import { text } from "../auth/validate.js";

/** How recently a Google account (no password) must have signed in to delete itself. */
const RECENT_SIGN_IN_MINUTES = 10;

export async function deleteStudent(userId) {
  const files = await transaction(async (db) => {
    // The row lock makes a ban and a deletion happen one after the other, never both at once.
    const { rows } = await db.query(
      "select status from users where id = $1 and role = 'student' and deleted_at is null for update",
      [userId],
    );
    if (!rows[0]) throw new HttpError(404, "STUDENT_NOT_FOUND", "Student not found.");
    if (rows[0].status === "suspended" || rows[0].status === "banned") {
      throw new HttpError(409, "ACCOUNT_BLOCKED", "A suspended or banned account can't be deleted.");
    }
    return (await db.query("select delete_account($1) as key", [userId])).rows;
  });
  // After the commit: the account is gone even if a file can't be removed.
  await Promise.all(files.map((f) => removeDocument(f.key).catch((err) => console.error("File not removed:", err.message))));
}

export const accountRouter = Router();

const limit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user.id),
  handler: (req, res) => res.status(429).json({ code: "RATE_LIMITED", message: "Too many attempts. Please wait a moment." }),
});

accountRouter.delete("/me", requireAuth, limit, async (req, res) => {
  if (req.user.role !== "student") throw new HttpError(403, "FORBIDDEN", "Only student accounts can be deleted here.");
  if (req.body?.confirm !== "DELETE") throw new HttpError(422, "VALIDATION_ERROR", "Type DELETE to confirm.");
  if (req.user.password_hash) {
    if (!(await bcrypt.compare(text(req.body.currentPassword), req.user.password_hash))) {
      throw new HttpError(401, "WRONG_PASSWORD", "Your current password is incorrect.");
    }
  } else {
    const recent = await queryOne(
      "select 1 from refresh_tokens where token_hash = $1 and created_at > now() - make_interval(mins => $2)",
      [req.tokenHash, RECENT_SIGN_IN_MINUTES],
    );
    if (!recent) throw new HttpError(403, "REAUTH_REQUIRED", "For your security, sign out, sign in again, then delete your account.");
  }
  await deleteStudent(req.user.id);
  res.status(204).end();
});
