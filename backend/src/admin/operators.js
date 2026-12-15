/**
 * /admin/operators: who can use the admin area, with which role and permissions. Contract: docs/operators.md.
 *
 * Only the super admin writes. Everything is checked here, never trusted from the client:
 * the super admin can't be touched (also enforced by triggers), nobody changes their own account, there is one
 * super admin, and every change is written to the audit log in the same transaction.
 */
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { config } from "../config.js";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { mailer } from "../mail.js";
import { requireAdmin, requireAuth, requireSuperAdmin } from "../auth/middleware.js";
import { createSession, hashToken } from "../auth/sessions.js";
import { findUser, publicUser } from "../auth/users.js";
import { EMAIL_PATTERN, cleanName, nameProblem, passwordProblem, text } from "../auth/validate.js";
import { audit } from "./audit.js";
import { ALL_PERMISSIONS, ASSIGNABLE_ROLES, PERMISSION_GROUPS, ROLE_PRESETS, normalizePermissions, roleLabel } from "./permissions.js";

export const adminOperatorsRouter = Router();
export const operatorInvitationsRouter = Router();

const REASON_MIN = 10;
const REASON_MAX = 500;
const INVITE_DAYS = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ["active", "invited", "suspended"];
const ROLES = ["super_admin", "admin", "moderator"];

const SELECT = `select u.id as uid, u.public_id as id, u.full_name as "fullName", u.email, u.matricule,
       o.role, o.status, o.permissions, o.suspended_reason as "statusReason", o.created_at as "createdAt",
       ib.full_name as "invitedBy", o.invited_at as "invitedAt", o.invite_expires_at as "inviteExpiresAt",
       u.last_login_at as "lastActiveAt"
  from operators o
  join users u on u.id = o.user_id and u.deleted_at is null
  left join users ib on ib.id = o.invited_by`;

const hide = ({ uid: _uid, ...op }) => op;
const labelOf = (key) => PERMISSION_GROUPS.flatMap((g) => g.permissions).find((p) => p.key === key)?.label ?? key;
const listLabels = (keys) => (keys.length ? keys.map(labelOf).join(", ") : "None");

const field = (message, fields) => new HttpError(422, "VALIDATION_ERROR", message, { fields });

/** A target operator, locked for update. 404 if unknown, 409 if it is the caller or the super admin. */
async function loadTarget(db, req) {
  const row = UUID.test(req.params.id) && (await db.query(`${SELECT} where u.public_id = $1 for update of o`, [req.params.id])).rows[0];
  if (!row) throw new HttpError(404, "OPERATOR_NOT_FOUND", "Operator not found.");
  if (row.uid === req.user.id) throw new HttpError(409, "SELF_ACTION", "You can't do this to your own account.");
  if (row.role === "super_admin") throw new HttpError(409, "SUPER_ADMIN_PROTECTED", "The super admin account can't be changed.");
  return row;
}
const target = (op) => ({ type: "operator", id: op.id, label: op.fullName });

const reasonOf = (req, required) => {
  const reason = text(req.body?.reason).trim().slice(0, REASON_MAX);
  if (required && reason.length < REASON_MIN) throw new HttpError(422, "REASON_REQUIRED", `Give a reason of at least ${REASON_MIN} characters.`);
  return reason || null;
};

/** A fresh invitation link; the database keeps only the hash. The link works once, for INVITE_DAYS days. */
async function issueInvitation(db, op, actorId) {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `update operators set status = 'invited', invite_token_hash = $2, invite_expires_at = now() + make_interval(days => $3),
            invited_at = now(), invited_by = $4 where user_id = $1`,
    [op.uid, hashToken(token), INVITE_DAYS, actorId],
  );
  return token;
}

/** After the transaction commits: a mail problem must not undo the invitation (the super admin can resend it). */
async function sendInvitation(op, token, inviter) {
  try {
    await mailer.send({
      to: op.email,
      subject: "You're invited to run TANAWAR",
      text:
        `Hello ${op.fullName},\n\n${inviter} invited you as ${roleLabel[op.role].toLowerCase()} on TANAWAR.\n\n` +
        `Set your password to activate your account (the link works once, for ${INVITE_DAYS} days):\n` +
        `${config.appUrl}/accept-invite#token=${token}\n\nYour login id is ${op.matricule}.\n\nIf you weren't expecting this, ignore this message.`,
    });
    return true;
  } catch (err) {
    console.error("Operator invitation e-mail not sent:", err.message);
    return false;
  }
}

const readOne = async (publicId) => hide(await queryOne(`${SELECT} where u.public_id = $1`, [publicId]));

/* ───────────── reading (any active operator) ───────────── */

adminOperatorsRouter.get("/permissions", requireAuth, requireAdmin, (req, res) => {
  res.json({
    groups: PERMISSION_GROUPS,
    roles: [
      { key: "super_admin", label: roleLabel.super_admin, assignable: false, permissions: ALL_PERMISSIONS, all: true,
        description: "Full access to everything, including operators. There is exactly one." },
      { key: "admin", label: roleLabel.admin, assignable: true, permissions: ROLE_PRESETS.admin, all: false,
        description: "Starts with every permission except operator management. Adjustable per person." },
      { key: "moderator", label: roleLabel.moderator, assignable: true, permissions: ROLE_PRESETS.moderator, all: false,
        description: "Starts with session, study room and report moderation. No account actions. Adjustable per person." },
    ],
  });
});

adminOperatorsRouter.get("/", requireAuth, requireAdmin, async (req, res) => {
  const superAdmin = req.user.operator_role === "super_admin";
  const where = [];
  const params = [];
  const q = text(req.query.q).trim().slice(0, 100);
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, "\\$&")}%`);
    where.push(`(u.full_name ilike $${params.length} or u.email ilike $${params.length})`);
  }
  for (const [name, allowed, column] of [["role", ROLES, "o.role"], ["status", STATUSES, "o.status"]]) {
    const value = text(req.query[name]);
    if (!value) continue;
    if (!allowed.includes(value)) throw new HttpError(400, "BAD_REQUEST", `Unknown value for "${name}".`);
    params.push(value);
    where.push(`${column}::text = $${params.length}`);
  }
  const [rows, counts] = await Promise.all([
    query(
      `${SELECT} ${where.length ? `where ${where.join(" and ")}` : ""}
        order by (o.role = 'super_admin') desc, lower(u.full_name), u.id`,
      params,
    ),
    queryOne(
      `select count(*) filter (where o.status = 'active')::int as active,
              count(*) filter (where o.status = 'invited')::int as invited,
              count(*) filter (where o.status = 'suspended')::int as suspended
         from operators o join users u on u.id = o.user_id and u.deleted_at is null`,
    ),
  ]);
  res.json({
    me: req.user.public_id,
    canManage: superAdmin,
    counts,
    // Others' permissions are for the super admin; everyone sees their own.
    items: rows.rows.map((r) => ({ ...hide(r), permissions: superAdmin || r.uid === req.user.id ? r.permissions : null })),
  });
});

/* ───────────── writing (super admin only) ───────────── */

const manage = [requireAuth, requireSuperAdmin];

function readPermissions(body, role) {
  if (body.permissions === undefined) return null;
  const permissions = normalizePermissions(body.permissions);
  if (!permissions) throw field("Unknown permission.", { permissions: "Choose from the permission list." });
  return role === "moderator" || role === "admin" ? permissions : null;
}

function readRole(value) {
  if (value === "super_admin") throw new HttpError(422, "INVALID_ROLE", "There is only one super admin.", { fields: { role: "Choose administrator or moderator." } });
  if (!ASSIGNABLE_ROLES.includes(value)) throw field("Choose a role.", { role: "Choose administrator or moderator." });
  return value;
}

adminOperatorsRouter.post("/", manage, async (req, res) => {
  const body = req.body ?? {};
  const fullName = cleanName(body.fullName);
  const email = text(body.email).trim().toLowerCase();
  const fields = {};
  if (nameProblem(fullName)) fields.fullName = "Enter the first and last name (80 characters at most).";
  if (!EMAIL_PATTERN.test(email) || email.length > 254) fields.email = "Enter a valid email address.";
  if (Object.keys(fields).length) throw field("Some fields need your attention.", fields);
  const role = readRole(body.role);
  const permissions = readPermissions(body, role) ?? ROLE_PRESETS[role];

  // The account can't be used until the invitation is accepted: nobody knows this random password.
  const lock = await bcrypt.hash(randomBytes(24).toString("hex"), 10);
  let created;
  try {
    created = await transaction(async (db) => {
      const user = (
        await db.query(
          `insert into users (email, full_name, matricule, password_hash, role, verification_status)
           values ($1, $2, nextval('operator_matricule_seq')::text, $3, 'admin', 'approved') returning id, public_id, matricule`,
          [email, fullName, lock],
        )
      ).rows[0];
      await db.query("insert into user_settings (user_id) values ($1)", [user.id]);
      // operators_invite_ck wants an invited row to carry a token hash from the start: a random one here, replaced by
      // the real link's hash just below (same transaction).
      await db.query(
        "insert into operators (user_id, role, status, permissions, invite_token_hash) values ($1, $2, 'invited', $3, $4)",
        [user.id, role, permissions, hashToken(randomBytes(32).toString("base64url"))],
      );
      const op = { uid: user.id, id: user.public_id, fullName, email, role, matricule: user.matricule };
      const token = await issueInvitation(db, op, req.user.id);
      await audit(db, req.user, {
        action: "operator_invited", category: "operators", target: target(op),
        changes: [
          { field: "role", label: "Role", from: null, to: roleLabel[role] },
          { field: "permissions", label: "Permissions", from: null, to: listLabels(permissions) },
        ],
      });
      return { op, token };
    });
  } catch (err) {
    if (err.constraint === "users_email_uk") throw new HttpError(409, "EMAIL_TAKEN", "This email already has an account.", { fields: { email: "This email already has an account." } });
    throw err;
  }
  const emailSent = await sendInvitation(created.op, created.token, req.user.full_name);
  res.status(201).json({ ...(await readOne(created.op.id)), emailSent });
});

adminOperatorsRouter.patch("/:id", manage, async (req, res) => {
  const body = req.body ?? {};
  await transaction(async (db) => {
    const op = await loadTarget(db, req);
    const fullName = body.fullName === undefined ? op.fullName : cleanName(body.fullName);
    if (nameProblem(fullName)) throw field("Enter the first and last name (80 characters at most).", { fullName: "Enter the first and last name." });
    const role = body.role === undefined ? op.role : readRole(body.role);
    // A new role without explicit permissions starts from that role's defaults.
    const permissions = readPermissions(body, role) ?? (role === op.role ? op.permissions : ROLE_PRESETS[role]);

    const added = permissions.filter((k) => !op.permissions.includes(k));
    const removed = op.permissions.filter((k) => !permissions.includes(k));
    const nameChanged = fullName !== op.fullName;
    const roleChanged = role !== op.role;
    if (!nameChanged && !roleChanged && !added.length && !removed.length) return;

    if (nameChanged) await db.query("update users set full_name = $2 where id = $1", [op.uid, fullName]);
    await db.query("update operators set role = $2, permissions = $3, updated_at = now() where user_id = $1", [op.uid, role, permissions]);
    const t = { ...target(op), label: fullName };
    if (roleChanged) {
      await audit(db, req.user, {
        action: "operator_role_changed", category: "operators", target: t,
        changes: [{ field: "role", label: "Role", from: roleLabel[op.role], to: roleLabel[role] }],
      });
    }
    if (added.length || removed.length) {
      await audit(db, req.user, {
        action: "operator_permissions_changed", category: "operators", target: t,
        changes: [{ field: "permissions", label: "Permissions", from: listLabels(op.permissions), to: listLabels(permissions) }],
      });
    }
    if (nameChanged) {
      await audit(db, req.user, {
        action: "operator_renamed", category: "operators", target: t,
        changes: [{ field: "fullName", label: "Name", from: op.fullName, to: fullName }],
      });
    }
  });
  res.json(await readOne(req.params.id));
});

adminOperatorsRouter.post("/:id/suspend", manage, async (req, res) => {
  const reason = reasonOf(req, true);
  await transaction(async (db) => {
    const op = await loadTarget(db, req);
    if (op.status !== "active") throw new HttpError(409, "INVALID_TRANSITION", "This operator's status has changed. Refresh to see it.");
    await db.query(
      "update operators set status = 'suspended', suspended_at = now(), suspended_by = $2, suspended_reason = $3, updated_at = now() where user_id = $1",
      [op.uid, req.user.id, reason],
    );
    // Signed out everywhere now; requireAuth also refuses a suspended operator's token.
    await db.query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [op.uid]);
    await audit(db, req.user, { action: "operator_suspended", category: "operators", target: target(op), reason });
  });
  res.status(204).end();
});

adminOperatorsRouter.post("/:id/reactivate", manage, async (req, res) => {
  await transaction(async (db) => {
    const op = await loadTarget(db, req);
    if (op.status !== "suspended") throw new HttpError(409, "INVALID_TRANSITION", "This operator's status has changed. Refresh to see it.");
    await db.query(
      "update operators set status = 'active', suspended_at = null, suspended_by = null, suspended_reason = null, updated_at = now() where user_id = $1",
      [op.uid],
    );
    await audit(db, req.user, { action: "operator_reactivated", category: "operators", target: target(op) });
  });
  res.status(204).end();
});

adminOperatorsRouter.post("/:id/resend-invite", manage, async (req, res) => {
  const { op, token } = await transaction(async (db) => {
    const op = await loadTarget(db, req);
    if (op.status !== "invited") throw new HttpError(409, "INVALID_TRANSITION", "This operator's status has changed. Refresh to see it.");
    const token = await issueInvitation(db, op, req.user.id); // the previous link stops working
    await audit(db, req.user, { action: "invitation_resent", category: "operators", target: target(op) });
    return { op, token };
  });
  const emailSent = await sendInvitation(op, token, req.user.full_name);
  res.json({ emailSent });
});

adminOperatorsRouter.delete("/:id", manage, async (req, res) => {
  const reason = reasonOf(req, false);
  await transaction(async (db) => {
    const op = await loadTarget(db, req);
    await db.query("update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [op.uid]);
    await db.query("delete from operators where user_id = $1", [op.uid]);
    // Frees the e-mail and login id; the row stays so past entries still point at someone.
    await db.query(
      `update users set deleted_at = now(), matricule = null, email = 'removed-' || id || '@deleted.invalid' where id = $1`,
      [op.uid],
    );
    await audit(db, req.user, {
      action: op.status === "invited" ? "invitation_revoked" : "operator_removed", category: "operators", target: target(op), reason,
    });
  });
  res.status(204).end();
});

/* ───────────── accepting an invitation (public: the link is the credential) ───────────── */

const limit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ code: "RATE_LIMITED", message: "Too many attempts. Please wait a moment." }),
});

const INVALID_LINK = () => new HttpError(404, "INVITATION_INVALID", "This invitation link is invalid or has expired. Ask the super admin to send a new one.");
const FIND_INVITATION = `${SELECT} where o.invite_token_hash = $1 and o.status = 'invited' and o.invite_expires_at > now()`;

operatorInvitationsRouter.post("/lookup", limit, async (req, res) => {
  const op = await queryOne(FIND_INVITATION, [hashToken(text(req.body?.token))]);
  if (!op) throw INVALID_LINK();
  res.json({ fullName: op.fullName, email: op.email, role: op.role, matricule: op.matricule });
});

operatorInvitationsRouter.post("/accept", limit, async (req, res) => {
  const password = text(req.body?.password);
  const problem = passwordProblem(password);
  if (problem) throw field(problem, { password: problem });
  const hash = await bcrypt.hash(password, 12);
  const userId = await transaction(async (db) => {
    const op = (await db.query(`${FIND_INVITATION} for update of o`, [hashToken(text(req.body?.token))])).rows[0];
    if (!op) throw INVALID_LINK();
    await db.query(
      "update operators set status = 'active', invite_token_hash = null, invite_expires_at = null, activated_at = now(), updated_at = now() where user_id = $1",
      [op.uid],
    );
    await db.query("update users set password_hash = $2, email_verified_at = now(), last_login_at = now() where id = $1", [op.uid, hash]);
    await audit(db, { id: op.uid, full_name: op.fullName }, { action: "operator_activated", category: "operators", target: target(op) });
    return op.uid;
  });
  const user = await findUser("u.id = $1", [userId]);
  res.json({ token: await createSession(userId, req), user: publicUser(user) });
});
