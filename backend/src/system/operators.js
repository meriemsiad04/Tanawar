/**
 * /admin/operators: admin accounts, their roles, and invitations. Contract: docs/system-admin.md.
 *
 *   GET    /admin/operators                    → { items: [Operator], me }          every operator
 *   POST   /admin/operators { fullName, email, role }  → 201 Operator (status "invited")   409 EMAIL_TAKEN
 *   PATCH  /admin/operators/:id { role }       → Operator
 *   POST   /admin/operators/:id/suspend { reason }  → 204   their next request gets 403 ACCOUNT_SUSPENDED
 *   POST   /admin/operators/:id/reactivate     → 204   suspended only; old devices must sign in again
 *   POST   /admin/operators/:id/resend-invite  → 204   invited only; the previous link stops working
 *   DELETE /admin/operators/:id                → 204   revokes an invitation, or removes the account's access
 *
 * Writes: super admin only (adminRules → 403 FORBIDDEN). 409 SELF_ACTION on your own account, 409 LAST_SUPER_ADMIN
 * when no active super admin would be left, 409 INVALID_TRANSITION when the status no longer allows the action,
 * 404 OPERATOR_NOT_FOUND. Every write logs a change in the same transaction.
 *
 * `id` is the account's public id, or the invitation's public id while it is "invited".
 */
import { randomBytes } from "node:crypto";
import { Router } from "express";
import { config } from "../config.js";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { mailer } from "../mail.js";
import { hashToken } from "../auth/sessions.js";
import { logChange } from "./activityLog.js";
import { EMAIL, UUID, cleanName, iso, requiredReason, text } from "./common.js";
import { ROLES, ROLE_LABELS } from "./permissions.js";

export const operatorsRouter = Router();

export const INVITATION_DAYS = 7;

/** Accounts (active / suspended) and open invitations, in one list. */
const LIST = `
  select u.public_id as id, u.full_name, u.email, o.role::text as role,
         case when u.status in ('suspended', 'banned') then 'suspended' else 'active' end as status,
         o.created_at, i.full_name as invited_by,
         (select max(t.last_used_at) from refresh_tokens t where t.user_id = u.id) as last_active_at,
         case when u.status in ('suspended', 'banned') then
           (select l.reason from admin_activity_log l
             where l.target_public_id = u.public_id and l.action = 'operator_suspended'
             order by l.at desc, l.id desc limit 1) end as status_reason
    from operators o
    join users u on u.id = o.user_id and u.deleted_at is null
    left join users i on i.id = o.invited_by
  union all
  select v.public_id, v.full_name, v.email, v.role::text, 'invited', v.created_at, i.full_name, null, null
    from operator_invitations v
    left join users i on i.id = v.invited_by
   where v.accepted_at is null and v.revoked_at is null`;

const toOperator = (r) => ({
  id: r.id,
  fullName: r.full_name,
  email: r.email,
  role: r.role,
  status: r.status,
  statusReason: r.status_reason ?? null,
  createdAt: iso(r.created_at),
  invitedBy: r.invited_by ?? null,
  lastActiveAt: iso(r.last_active_at),
});

async function readOperator(id) {
  const row = await queryOne(`select * from (${LIST}) x where x.id = $1`, [id]);
  return row && toOperator(row);
}

operatorsRouter.get("/", async (req, res) => {
  const { rows } = await query(
    `select * from (${LIST}) x
      order by case x.status when 'active' then 0 when 'invited' then 1 else 2 end,
               case x.role when 'super_admin' then 0 when 'admin' then 1 else 2 end, lower(x.full_name)`,
  );
  res.json({ items: rows.map(toOperator), me: req.user.public_id });
});

/* ───────────── shared checks ───────────── */

const notFound = () => new HttpError(404, "OPERATOR_NOT_FOUND", "Operator not found.");
const conflict = (code, message) => new HttpError(409, code, message);
const transition = () => conflict("INVALID_TRANSITION", "This operator's status has changed. Refresh to see it.");

/**
 * The target, locked for this transaction: { kind: "account", ... } or { kind: "invitation", ... }.
 * Every super-admin row is locked too, so two demotions can't each think the other one is still there.
 */
async function lockTarget(db, req) {
  const id = req.params.id;
  if (!UUID.test(id)) throw notFound();
  await db.query("select user_id from operators where role = 'super_admin' order by user_id for update");
  const account = (
    await db.query(
      `select u.id, u.public_id, u.full_name, u.email, u.status, o.role
         from operators o join users u on u.id = o.user_id
        where u.public_id = $1 and u.deleted_at is null
          for update of o, u`,
      [id],
    )
  ).rows[0];
  if (account) {
    if (account.id === req.user.id) throw conflict("SELF_ACTION", "You can't do this to your own account.");
    return { kind: "account", ...account, blocked: ["suspended", "banned"].includes(account.status) };
  }
  const invitation = (
    await db.query(
      `select * from operator_invitations
        where public_id = $1 and accepted_at is null and revoked_at is null for update`,
      [id],
    )
  ).rows[0];
  if (invitation) return { kind: "invitation", ...invitation };
  throw notFound();
}

/** 409 LAST_SUPER_ADMIN if `target` is the only active super admin left (call after lockTarget). */
async function assertNotLastSuperAdmin(db, target) {
  if (target.kind !== "account" || target.role !== "super_admin" || target.blocked) return;
  const { n } = (
    await db.query(
      `select count(*)::int as n from operators o join users u on u.id = o.user_id
        where o.role = 'super_admin' and u.deleted_at is null and u.status not in ('suspended', 'banned')
          and u.id <> $1`,
      [target.id],
    )
  ).rows[0];
  if (n === 0) throw conflict("LAST_SUPER_ADMIN", "There must always be at least one active super admin.");
}

const asTarget = (t) => ({ type: "operator", id: t.public_id, label: t.full_name });
const endSessions = (db, userId) =>
  db.query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [userId]);

/* ───────────── invitations ───────────── */

function validateInvite(body) {
  const fullName = cleanName(body?.fullName);
  const email = text(body?.email).trim().toLowerCase();
  const role = text(body?.role);
  const fields = {};
  if (fullName.split(" ").length < 2 || fullName.length > 80) fields.fullName = "Enter the first and last name (80 characters at most).";
  if (!EMAIL.test(email) || email.length > 254) fields.email = "Enter a valid email address.";
  if (!ROLES.includes(role)) fields.role = "Choose a role.";
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  return { fullName, email, role };
}

/** A new random link for an invitation; the database keeps only the hash. */
function newInvitationToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

async function sendInvitation({ email, fullName, role }, token) {
  // After "#", the token never reaches a web server's access log.
  const link = `${config.appUrl}/operator-invite#token=${token}`;
  try {
    await mailer.send({
      to: email,
      subject: "You're invited to the TANAWAR admin panel",
      text:
        `Hello ${fullName},\n\nYou have been invited to TANAWAR as ${ROLE_LABELS[role]}.\n` +
        `Choose your password here (the link works for ${INVITATION_DAYS} days):\n${link}\n\n` +
        `If you weren't expecting this, ignore this message.`,
    });
  } catch (err) {
    // The invitation exists; "Resend invitation" can try again.
    console.error("Operator invitation e-mail failed:", err.message);
  }
}

const emailTaken = () =>
  new HttpError(409, "EMAIL_TAKEN", "This email already has an account or an open invitation.", {
    fields: { email: "This email already has an account or an open invitation." },
  });

operatorsRouter.post("/", async (req, res) => {
  const invite = validateInvite(req.body);
  const { token, hash } = newInvitationToken();
  const id = await transaction(async (db) => {
    const taken = await db.query("select 1 from users where email = $1 and deleted_at is null", [invite.email]);
    if (taken.rowCount) throw emailTaken();
    let row;
    try {
      row = (
        await db.query(
          `insert into operator_invitations (email, full_name, role, token_hash, invited_by, expires_at)
           values ($1, $2, $3, $4, $5, now() + make_interval(days => $6))
           returning public_id, full_name`,
          [invite.email, invite.fullName, invite.role, hash, req.user.id, INVITATION_DAYS],
        )
      ).rows[0];
    } catch (err) {
      if (err.constraint === "operator_invitations_open_email_uk") throw emailTaken();
      throw err;
    }
    await logChange(db, req.user, {
      action: "operator_invited",
      category: "operators",
      target: asTarget(row),
      changes: [{ field: "role", label: "Role", from: null, to: ROLE_LABELS[invite.role] }],
    });
    return row.public_id;
  });
  await sendInvitation(invite, token);
  res.status(201).json(await readOperator(id));
});

operatorsRouter.post("/:id/resend-invite", async (req, res) => {
  const { token, hash } = newInvitationToken();
  const target = await transaction(async (db) => {
    const t = await lockTarget(db, req);
    if (t.kind !== "invitation") throw transition();
    await db.query(
      `update operator_invitations set token_hash = $2, expires_at = now() + make_interval(days => $3) where id = $1`,
      [t.id, hash, INVITATION_DAYS],
    );
    await logChange(db, req.user, { action: "invitation_resent", category: "operators", target: asTarget(t) });
    return t;
  });
  await sendInvitation({ email: target.email, fullName: target.full_name, role: target.role }, token);
  res.status(204).end();
});

/* ───────────── role and status ───────────── */

operatorsRouter.patch("/:id", async (req, res) => {
  const role = text(req.body?.role);
  if (!ROLES.includes(role)) {
    throw new HttpError(422, "VALIDATION_ERROR", "Choose a role.", { fields: { role: "Choose a role." } });
  }
  await transaction(async (db) => {
    const t = await lockTarget(db, req);
    if (t.role === role) return;
    if (role !== "super_admin") await assertNotLastSuperAdmin(db, t);
    if (t.kind === "account") await db.query("update operators set role = $2 where user_id = $1", [t.id, role]);
    else await db.query("update operator_invitations set role = $2 where id = $1", [t.id, role]);
    await logChange(db, req.user, {
      action: "operator_role_changed",
      category: "operators",
      target: asTarget(t),
      changes: [{ field: "role", label: "Role", from: ROLE_LABELS[t.role], to: ROLE_LABELS[role] }],
    });
  });
  res.json(await readOperator(req.params.id));
});

operatorsRouter.post("/:id/suspend", async (req, res) => {
  const reason = requiredReason(req.body);
  await transaction(async (db) => {
    const t = await lockTarget(db, req);
    if (t.kind !== "account" || t.blocked) throw transition();
    await assertNotLastSuperAdmin(db, t);
    // requireAuth refuses a suspended account on its very next request (403 ACCOUNT_SUSPENDED, which the
    // frontend answers by signing out). Its tokens are revoked on reactivation instead, see below.
    await db.query("update users set status = 'suspended', updated_at = now() where id = $1", [t.id]);
    await logChange(db, req.user, { action: "operator_suspended", category: "operators", target: asTarget(t), reason });
  });
  res.status(204).end();
});

operatorsRouter.post("/:id/reactivate", async (req, res) => {
  await transaction(async (db) => {
    const t = await lockTarget(db, req);
    if (t.kind !== "account" || !t.blocked) throw transition();
    await db.query("update users set status = 'active', updated_at = now() where id = $1", [t.id]);
    await endSessions(db, t.id); // devices signed in before the suspension don't come back to life
    await logChange(db, req.user, { action: "operator_reactivated", category: "operators", target: asTarget(t) });
  });
  res.status(204).end();
});

/**
 * Removing access keeps the account row (deleted_at set, matricule freed), so the change log keeps the name,
 * and the e-mail can be invited again later.
 */
operatorsRouter.delete("/:id", async (req, res) => {
  await transaction(async (db) => {
    const t = await lockTarget(db, req);
    if (t.kind === "invitation") {
      await db.query("update operator_invitations set revoked_at = now() where id = $1", [t.id]);
      await logChange(db, req.user, { action: "invitation_revoked", category: "operators", target: asTarget(t) });
      return;
    }
    await assertNotLastSuperAdmin(db, t);
    await db.query("update users set deleted_at = now(), matricule = null, updated_at = now() where id = $1", [t.id]);
    await endSessions(db, t.id);
    await logChange(db, req.user, { action: "operator_removed", category: "operators", target: asTarget(t) });
  });
  res.status(204).end();
});
