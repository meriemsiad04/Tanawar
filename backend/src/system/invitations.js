/**
 * The invited operator's side (no sign-in needed: the link's token is the proof).
 *
 *   POST /operator-invitations/check  { token }            → { fullName, email, role, expiresAt }
 *   POST /operator-invitations/accept { token, password }  → 201 { matricule, token, user }
 *
 * The token travels in the body, not the URL, so it stays out of access logs. A wrong, used, revoked or expired
 * token → 404 INVITATION_INVALID. Accepting creates the admin account with a generated matricule (sign-in is by
 * matricule) and signs it in; the operator should note the matricule shown once.
 */
import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { query, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { createSession, hashToken } from "../auth/sessions.js";
import { findUser, publicUser } from "../auth/users.js";
import { logChange } from "./activityLog.js";
import { iso, passwordProblem, text } from "./common.js";

export const invitationsRouter = Router();

invitationsRouter.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ code: "RATE_LIMITED", message: "Too many attempts. Please wait a moment." }),
  }),
);

const invalidLink = () => new HttpError(404, "INVITATION_INVALID", "This invitation link is invalid or has expired.");

const OPEN = "accepted_at is null and revoked_at is null and expires_at > now()";

/** Staff matricules look like the seeded admin's: 12 digits starting with 10. */
const staffMatricule = () => `10${String(randomInt(0, 10_000_000_000)).padStart(10, "0")}`;

invitationsRouter.post("/check", async (req, res) => {
  const token = text(req.body?.token);
  const { rows } = await query(
    `select full_name, email, role, expires_at from operator_invitations where token_hash = $1 and ${OPEN}`,
    [hashToken(token)],
  );
  const inv = rows[0];
  if (!token || !inv) throw invalidLink();
  res.json({ fullName: inv.full_name, email: inv.email, role: inv.role, expiresAt: iso(inv.expires_at) });
});

invitationsRouter.post("/accept", async (req, res) => {
  const token = text(req.body?.token);
  const password = text(req.body?.password);
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(422, "VALIDATION_ERROR", problem, { fields: { password: problem } });
  if (!token) throw invalidLink();
  const hash = await bcrypt.hash(password, 12); // slow: outside the transaction

  const userId = await transaction(async (db) => {
    const inv = (
      await db.query(`select * from operator_invitations where token_hash = $1 and ${OPEN} for update`, [hashToken(token)])
    ).rows[0];
    if (!inv) throw invalidLink();

    let user;
    for (let attempt = 0; !user; attempt++) {
      await db.query("savepoint new_operator");
      try {
        user = (
          await db.query(
            `insert into users (email, full_name, matricule, password_hash, role, verification_status, email_verified_at)
             values ($1, $2, $3, $4, 'admin', 'approved', now()) returning id, public_id, full_name`,
            [inv.email, inv.full_name, staffMatricule(), hash],
          )
        ).rows[0];
      } catch (err) {
        await db.query("rollback to savepoint new_operator");
        if (err.constraint === "users_email_uk") {
          throw new HttpError(409, "EMAIL_TAKEN", "This email already has an account. Ask a super admin for a new invitation.");
        }
        if (err.constraint !== "users_matricule_uk" || attempt >= 5) throw err;
      }
    }
    // The users trigger created the operators row; give it the invited role.
    await db.query("update operators set role = $2, invited_by = $3 where user_id = $1", [user.id, inv.role, inv.invited_by]);
    await db.query("insert into user_settings (user_id) values ($1) on conflict do nothing", [user.id]);
    await db.query("update operator_invitations set accepted_at = now(), accepted_user_id = $2 where id = $1", [inv.id, user.id]);
    await logChange(db, user, {
      action: "invitation_accepted",
      category: "operators",
      target: { type: "operator", id: user.public_id, label: user.full_name },
    });
    return user.id;
  });

  const user = await findUser("u.id = $1", [userId]);
  res.status(201).json({ matricule: user.matricule, token: await createSession(user.id, req), user: publicUser(user) });
});
