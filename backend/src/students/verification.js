/**
 * /students/me/verification: a student's own status, and resubmission after a rejection.
 * Open to pending and rejected students, so no requireVerified here. Contract: docs/registration-verification.md.
 */
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { platformSettings } from "../system/settings.js";
import { requireAuth } from "../auth/middleware.js";
import { removeDocument, storeDocument, uploadDocument } from "../auth/documents.js";
import { validateRegistration } from "../auth/validate.js";

export const verificationRouter = Router();

const status = (userId) =>
  queryOne(
    `select u.verification_status as status, u.full_name as "fullName", u.matricule, s.document_type as "documentType",
            s.submitted_at as "submittedAt", s.reviewed_at as "reviewedAt", s.rejection_reason as "rejectionReason"
       from users u
       left join lateral (
         select * from verification_submissions v where v.user_id = u.id order by v.submitted_at desc, v.id desc limit 1
       ) s on true
      where u.id = $1`,
    [userId],
  );

const limit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user.id),
  handler: (req, res) => res.status(429).json({ code: "RATE_LIMITED", message: "Too many attempts. Please wait a moment." }),
});

verificationRouter.get("/me/verification", requireAuth, async (req, res) => res.json(await status(req.user.id)));

verificationRouter.post("/me/verification", requireAuth, limit, uploadDocument, async (req, res) => {
  // Same rules as sign-up, minus e-mail and password ("google" skips those two).
  const input = validateRegistration({ ...req.body, method: "google" });
  // Admin > Settings > "Verification attempts": the sign-up counts as the first one.
  const max = await platformSettings().then((s) => s.maxVerificationAttempts, () => null);
  if (max) {
    const { n } = await queryOne("select count(*)::int as n from verification_submissions where user_id = $1", [req.user.id]);
    if (n >= max) {
      throw new HttpError(403, "TOO_MANY_ATTEMPTS", `You have used all ${max} verification attempts. Contact the support team to continue.`);
    }
  }
  const document = await storeDocument(req.file, input.documentType);
  try {
    await queryOne("select resubmit_verification($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
      req.user.id, input.fullName, input.matricule, input.documentType,
      document.storageKey, document.originalName, document.mimeType, document.size, document.sha256,
    ]);
  } catch (err) {
    await removeDocument(document.storageKey); // not accepted, so don't keep their document
    throw err;
  }
  res.json(await status(req.user.id));
});
