/**
 * /admin/logins: sign-ins (one row of refresh_tokens per signed-in device) and forced sign-out.
 * Needs the students.manage permission; sign-ins of other operators are only for the super admin.
 *
 *   GET    /admin/logins?q=&role=student|operator&status=active|signed_out|expired&period=1|7|30|90&user=&page=&pageSize=
 *          → { items: [Login], total, page, pageSize, counts: { active } }    newest sign-in first
 *          Login = { id, user: { id, fullName, matricule, role }, device, browser, os, ipAddress,
 *                    signedInAt, lastActiveAt, expiresAt, status, current }
 *   DELETE /admin/logins/:id                 → 204   signs that device out at once        409 INVALID_TRANSITION if ended
 *   POST   /admin/logins/sign-out-all { userId }  → { signedOut }   every device of one account
 *
 * 409 SELF_ACTION for your own sign-ins (use Settings → Devices). Each sign-out is logged in the change log.
 */
import { Router } from "express";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { audit } from "../admin/audit.js";
import { UUID, badRequest, iso, likePattern, oneOf, paging, text, whereBuilder } from "./common.js";

export const loginsRouter = Router();
loginsRouter.use(requireAuth, requirePermission("students.manage"));

const isSuperAdmin = (req) => req.user.operator_role === "super_admin";

const STATUS = `case when t.revoked_at is not null then 'signed_out'
                     when t.expires_at <= now() then 'expired' else 'active' end`;
const FROM = `from refresh_tokens t join users u on u.id = t.user_id and u.deleted_at is null`;

const toLogin = (r, currentHash) => ({
  id: String(r.id),
  user: { id: r.public_id, fullName: r.full_name, matricule: r.matricule, role: r.role === "admin" ? "operator" : "student" },
  device: r.device,
  browser: r.browser,
  os: r.os,
  ipAddress: r.ip_address,
  signedInAt: iso(r.created_at),
  lastActiveAt: iso(r.last_used_at),
  expiresAt: iso(r.expires_at),
  status: r.status,
  current: r.token_hash === currentHash,
});

loginsRouter.get("/", async (req, res) => {
  const where = whereBuilder();
  // An administrator who is not super admin only sees students' sign-ins.
  if (!isSuperAdmin(req)) where.add("u.role = 'student'");

  const q = text(req.query.q).trim().slice(0, 100);
  if (q) where.add("(u.full_name ilike ? or u.email ilike ? or u.matricule like ?)", ...Array(3).fill(likePattern(q)));
  const role = oneOf(req, "role", ["student", "operator"]);
  if (role) where.add("u.role = ?::user_role", role === "operator" ? "admin" : "student");
  const status = oneOf(req, "status", ["active", "signed_out", "expired"]);
  if (status) where.add(`${STATUS} = ?`, status);
  const period = oneOf(req, "period", ["1", "7", "30", "90"]);
  if (period) where.add("t.created_at >= now() - make_interval(days => ?)", Number(period));
  const user = text(req.query.user).trim();
  if (user) {
    if (!UUID.test(user)) throw badRequest("user");
    where.add("u.public_id = ?", user);
  }

  const { page, pageSize, offset } = paging(req, 25);
  const n = where.params.length;
  const [rows, total, active] = await Promise.all([
    query(
      `select t.*, host(t.ip_address) as ip_address, ${STATUS} as status, u.public_id, u.full_name, u.matricule, u.role
         ${FROM} ${where.sql()}
        order by t.created_at desc, t.id desc limit $${n + 1} offset $${n + 2}`,
      [...where.params, pageSize, offset],
    ),
    queryOne(`select count(*)::int as n ${FROM} ${where.sql()}`, where.params),
    queryOne(`select count(*)::int as n ${FROM} ${where.sql()} ${n ? "and" : "where"} ${STATUS} = 'active'`, where.params),
  ]);
  res.json({
    items: rows.rows.map((r) => toLogin(r, req.tokenHash)),
    total: total.n,
    page,
    pageSize,
    counts: { active: active.n },
  });
});

/** The account behind `userId` (internal id, public id, name, role), checked against the caller's rights. */
function checkAccount(req, account) {
  if (!account) throw new HttpError(404, "NOT_FOUND", "Not found.");
  if (account.user_id === req.user.id) {
    throw new HttpError(409, "SELF_ACTION", "Manage your own devices in Settings → Privacy & Security.");
  }
  if (account.role === "admin" && !isSuperAdmin(req)) {
    throw new HttpError(403, "FORBIDDEN", "Only the super admin can sign out another operator.");
  }
}

const logSignOut = (db, req, account, count) =>
  audit(db, req.user, {
    action: "login_revoked",
    category: account.role === "admin" ? "operators" : "students",
    target: { type: account.role === "admin" ? "operator" : "student", id: account.public_id, label: account.full_name },
    changes: [{ field: "devices", label: "Devices signed out", from: null, to: String(count) }],
  });

loginsRouter.delete("/:id", async (req, res) => {
  if (!/^\d{1,18}$/.test(req.params.id)) throw new HttpError(404, "NOT_FOUND", "Not found.");
  await transaction(async (db) => {
    const account = (
      await db.query(
        `select t.user_id, ${STATUS} as status, u.public_id, u.full_name, u.role
           ${FROM} where t.id = $1 for update of t`,
        [req.params.id],
      )
    ).rows[0];
    checkAccount(req, account);
    if (account.status !== "active") throw new HttpError(409, "INVALID_TRANSITION", "This device is already signed out.");
    await db.query("update refresh_tokens set revoked_at = now() where id = $1", [req.params.id]);
    await logSignOut(db, req, account, 1);
  });
  res.status(204).end();
});

loginsRouter.post("/sign-out-all", async (req, res) => {
  const userId = text(req.body?.userId);
  if (!UUID.test(userId)) throw new HttpError(404, "NOT_FOUND", "Not found.");
  const signedOut = await transaction(async (db) => {
    const account = (
      await db.query(
        "select id as user_id, public_id, full_name, role from users where public_id = $1 and deleted_at is null for update",
        [userId],
      )
    ).rows[0];
    checkAccount(req, account);
    const { rowCount } = await db.query(
      "update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null and expires_at > now()",
      [account.user_id],
    );
    if (rowCount) await logSignOut(db, req, account, rowCount);
    return rowCount;
  });
  res.json({ signedOut });
});
