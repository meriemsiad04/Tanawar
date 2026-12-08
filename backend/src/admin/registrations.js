/**
 * /admin/registrations/:id: open the submitted document, then approve or reject. A rejection e-mails the student.
 * `:id` is the verification submission. Contract and security rules: docs/registration-verification.md.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { config } from "../config.js";
import { pool, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { sendRejectionEmail } from "./rejectionEmail.js";

export const adminRegistrationsRouter = Router();
const reviewers = [requireAuth, requirePermission("registrations.review")];

const notFound = () => new HttpError(404, "REGISTRATION_NOT_FOUND", "Registration not found.");
const submissionId = (value) => {
  if (!/^\d{1,18}$/.test(value)) throw notFound();
  return value;
};

adminRegistrationsRouter.get("/:id/document", reviewers, async (req, res) => {
  const id = submissionId(req.params.id);
  // Records who opened the document, before a single byte is sent.
  const { key } = await queryOne("select log_document_access($1, $2) as key", [id, req.user.id]);
  const { mime_type: mimeType } = await queryOne("select mime_type from verification_submissions where id = $1", [id]);
  const file = path.join(config.uploadDir, key);
  const info = await stat(file).catch(() => null);
  if (!info) throw new HttpError(404, "DOCUMENT_MISSING", "The document file is missing from the server.");
  res.set({
    "Content-Type": mimeType,
    "Content-Length": info.size,
    "Content-Disposition": "inline",
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
});

/** Approves or rejects one pending submission, all or nothing. Reviewed already → 409 ALREADY_REVIEWED. */
async function review(id, adminId, approve, reason = null) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select review_registration($1, $2, $3, $4)", [id, adminId, approve, reason]);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return queryOne(
    `select s.id::text as id, s.status, u.full_name as "fullName", u.email
       from verification_submissions s join users u on u.id = s.user_id where s.id = $1`,
    [id],
  );
}

async function assertExists(id) {
  if (!(await queryOne("select 1 from verification_submissions where id = $1", [id]))) throw notFound();
}

adminRegistrationsRouter.post("/:id/approve", reviewers, async (req, res) => {
  const id = submissionId(req.params.id);
  await assertExists(id);
  res.json(await review(id, req.user.id, true));
});

adminRegistrationsRouter.post("/:id/reject", reviewers, async (req, res) => {
  const id = submissionId(req.params.id);
  const reason = text(req.body?.reason).trim();
  if (reason.length < 10 || reason.length > 500) {
    throw new HttpError(422, "VALIDATION_ERROR", "Give a reason of 10 to 500 characters.", { fields: { reason: "10 to 500 characters." } });
  }
  await assertExists(id);
  const registration = await review(id, req.user.id, false, reason);
  // After the commit: the decision stands even if the mail server is down.
  const emailStatus = await sendRejectionEmail(registration, { reason });
  res.json({ ...registration, emailStatus });
});
