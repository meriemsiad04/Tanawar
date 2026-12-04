/**
 * /admin/operators: the admin accounts (super admins and moderators), and /admin/moderator-permissions:
 * what moderators may do. Super admins only. Contract: docs/system-admin.md.
 */
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { config } from "../config.js";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requireSuperAdmin } from "../auth/middleware.js";
import { GRANTABLE } from "../auth/permissions.js";
import { hashToken } from "../auth/sessions.js";
import { MATRICULE_PATTERN, text } from "../auth/validate.js";
import { mailer } from "../mail.js";

const ROLES = ["super_admin", "moderator"];
const INVITE_DAYS = 7;
const REASON_MIN = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const superOnly = [requireAuth, requireSuperAdmin];

const SELECT = `select u.public_id as id, u.full_name as "fullName", u.email, u.matricule, u.admin_role as role,
    case when u.status in ('suspended', 'banned') then 'suspended'
         when u.invitation_pending then 'invited' else 'active' end as status,
    case when u.status = 'suspended' then
      (select s.reason from user_sanctions s where s.user_id = u.id order by s.created_at desc, s.id desc limit 1) end as "statusReason",
    u.created_at as "createdAt", i.full_name as "invitedBy",
    (select max(t.last_used_at) from refresh_tokens t where t.user_id = u.id) as "lastActiveAt"
  from users u left join users i on i.id = u.invited_by
 where u.role = 'admin' and u.deleted_at is null`;

const operator = (publicId) => queryOne(`${SELECT} and u.public_id = $1`, [publicId]);

export const adminOperatorsRouter = Router();

adminOperatorsRouter.get("/", superOnly, async (req, res) => {
  const { rows } = await query(`${SELECT} order by u.created_at, u.id`);
  res.json({ items: rows, me: req.user.public_id });
});

/** Creates a one-time "set your password" link (any older one stops working) and e-mails it. */
async function sendInvitation(userId, email) {
  const token = randomBytes(32).toString("base64url");
  await query("update auth_tokens set used_at = now() where user_id = $1 and purpose = 'password_reset' and used_at is null", [userId]);
  await query(
    `insert into auth_tokens (user_id, purpose, token_hash, expires_at)
     values ($1, 'password_reset', $2, now() + make_interval(days => $3))`,
    [userId, hashToken(token), INVITE_DAYS],
  );
  // After "#", the token is never sent to a web server, so it stays out of access logs.
  const link = `${config.appUrl}/accept-invite#token=${token}`;
  try {
    await mailer.send({
      to: email,
      subject: "You've been invited to help run TANAWAR",
      text: `You've been given an administration account on TANAWAR.\n\nChoose your password (the link works once, for ${INVITE_DAYS} days):\n${link}\n\nThen sign in with your matricule. If you weren't expecting this, ignore this message.`,
    });
  } catch (err) {
    console.error("Invitation e-mail not sent:", err.message);
    return "failed";
  }
  return mailer.configured ? "sent" : "not_configured";
}

adminOperatorsRouter.post("/", superOnly, async (req, res) => {
  const fullName = text(req.body?.fullName).trim().replace(/\s+/g, " ");
  const email = text(req.body?.email).trim().toLowerCase();
  const matricule = text(req.body?.matricule).trim();
  const role = text(req.body?.role);
  const fields = {};
  if (fullName.length < 2 || fullName.length > 80) fields.fullName = "Enter their full name (80 characters at most).";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) fields.email = "Enter a valid email address.";
  if (!MATRICULE_PATTERN.test(matricule)) fields.matricule = "A matricule is 8 to 14 digits.";
  if (!ROLES.includes(role)) fields.role = "Choose a role.";
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", Object.values(fields)[0], { fields });

  // The account can't be signed in to until the invitation is accepted: nobody knows this password.
  const placeholder = await bcrypt.hash(randomBytes(32).toString("base64url"), 12);
  let created;
  try {
    created = await queryOne(
      `insert into users (full_name, email, matricule, password_hash, role, admin_role, verification_status, invitation_pending, invited_by)
       values ($1, $2, $3, $4, 'admin', $5::admin_role, 'approved', true, $6) returning id, public_id`,
      [fullName, email, matricule, placeholder, role, req.user.id],
    );
  } catch (err) {
    if (err.constraint === "users_email_uk") throw new HttpError(409, "EMAIL_TAKEN", "An account already uses this email.");
    if (err.constraint === "users_matricule_uk") throw new HttpError(409, "MATRICULE_TAKEN", "An account already uses this matricule.");
    throw err;
  }
  const emailStatus = await sendInvitation(created.id, email);
  res.status(201).json({ ...(await operator(created.public_id)), emailStatus });
});

/**
 * Runs `change` on another operator inside a transaction. The super admin rows are locked, so two
 * requests at once can never leave TANAWAR without an active super admin.
 */
async function onOperator(req, change) {
  await transaction(async (db) => {
    const { rows: supers } = await db.query(
      `select id from users where role = 'admin' and admin_role = 'super_admin' and status = 'active'
          and not invitation_pending and deleted_at is null order by id for update`,
    );
    // The caller may have been demoted while waiting for the lock.
    if (!supers.some((s) => s.id === req.user.id)) throw new HttpError(403, "FORBIDDEN", "Super admins only.");
    const target = UUID.test(req.params.id)
      && (await db.query(
        `select id, email, status, admin_role, invitation_pending from users
          where public_id = $1 and role = 'admin' and deleted_at is null for update`,
        [req.params.id],
      )).rows[0];
    if (!target) throw new HttpError(404, "OPERATOR_NOT_FOUND", "Operator not found.");
    if (target.id === req.user.id) throw new HttpError(409, "SELF_ACTION", "You can't do this to your own account.");
    await change(db, target);
  });
}

const invalidTransition = () => new HttpError(409, "INVALID_TRANSITION", "This operator changed meanwhile. Refresh to see their status.");
const signOut = (db, userId) => db.query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [userId]);

adminOperatorsRouter.patch("/:id", superOnly, async (req, res) => {
  const role = text(req.body?.role);
  if (!ROLES.includes(role)) throw new HttpError(422, "VALIDATION_ERROR", "Choose a role.", { fields: { role: "Choose a role." } });
  await onOperator(req, (db, target) => db.query("update users set admin_role = $2::admin_role where id = $1", [target.id, role]));
  res.json(await operator(req.params.id));
});

adminOperatorsRouter.post("/:id/suspend", superOnly, async (req, res) => {
  const reason = text(req.body?.reason).trim().slice(0, 500);
  if (reason.length < REASON_MIN) throw new HttpError(422, "REASON_REQUIRED", `Give a reason of at least ${REASON_MIN} characters.`);
  await onOperator(req, async (db, target) => {
    if (target.status !== "active" || target.invitation_pending) throw invalidTransition();
    await db.query("update users set status = 'suspended' where id = $1", [target.id]);
    await db.query(
      "insert into user_sanctions (user_id, issued_by, type, reason, ends_at) values ($1, $2, 'suspension', $3, 'infinity')",
      [target.id, req.user.id, reason],
    );
    await signOut(db, target.id);
  });
  res.status(204).end();
});

adminOperatorsRouter.post("/:id/reactivate", superOnly, async (req, res) => {
  await onOperator(req, async (db, target) => {
    if (target.status !== "suspended") throw invalidTransition();
    await db.query("update users set status = 'active' where id = $1", [target.id]);
    await db.query(
      "insert into user_sanctions (user_id, issued_by, type, reason) values ($1, $2, 'lift', 'Reactivated by a super admin.')",
      [target.id, req.user.id],
    );
  });
  res.status(204).end();
});

adminOperatorsRouter.post("/:id/resend-invite", superOnly, async (req, res) => {
  let invited;
  await onOperator(req, (db, target) => {
    if (!target.invitation_pending) throw invalidTransition();
    invited = target;
  });
  res.json({ emailStatus: await sendInvitation(invited.id, invited.email) });
});

// Removes access or revokes an invitation. The row stays, so what they reviewed keeps their name.
adminOperatorsRouter.delete("/:id", superOnly, async (req, res) => {
  await onOperator(req, async (db, target) => {
    await db.query("update users set deleted_at = now() where id = $1", [target.id]);
    await db.query("update auth_tokens set used_at = now() where user_id = $1 and used_at is null", [target.id]);
    await signOut(db, target.id);
  });
  res.status(204).end();
});

export const moderatorPermissionsRouter = Router();

const current = async () => (await queryOne("select moderator_permissions as permissions from platform_settings")).permissions;

moderatorPermissionsRouter.get("/", superOnly, async (req, res) => {
  res.json({ permissions: await current() });
});

moderatorPermissionsRouter.put("/", superOnly, async (req, res) => {
  const wanted = req.body?.permissions;
  if (!Array.isArray(wanted) || wanted.some((p) => !GRANTABLE.includes(p))) {
    throw new HttpError(422, "VALIDATION_ERROR", "Unknown permission.");
  }
  await query("update platform_settings set moderator_permissions = $1, updated_by = $2, updated_at = now()", [
    GRANTABLE.filter((p) => wanted.includes(p)),
    req.user.id,
  ]);
  res.json({ permissions: await current() });
});
