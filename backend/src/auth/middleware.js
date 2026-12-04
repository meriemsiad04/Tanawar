/** Protect routes with these, in this order: requireAuth, then requireVerified, requireAdmin, requirePermission or requireSuperAdmin. */
import { query } from "../db.js";
import { HttpError } from "../http.js";
import { isSuperAdmin, permissionsOf } from "./permissions.js";
import { hashToken } from "./sessions.js";
import { assertNotBlocked, findUser } from "./users.js";

/** Reads "Authorization: Bearer <token>" and sets req.user. */
export async function requireAuth(req, res, next) {
  const token = /^Bearer (\S+)$/.exec(req.get("authorization") ?? "")?.[1];
  const user =
    token &&
    (await findUser(
      `u.id = (select user_id from refresh_tokens
                where token_hash = $1 and revoked_at is null and expires_at > now())`,
      [hashToken(token)],
    ));
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Please sign in again.");
  assertNotBlocked(user);
  if (user.status !== "active") throw new HttpError(401, "UNAUTHENTICATED", "Please sign in again.");

  req.user = user;
  req.tokenHash = hashToken(token);
  await query(
    `update refresh_tokens set last_used_at = now()
      where token_hash = $1 and last_used_at < now() - interval '1 minute'`,
    [req.tokenHash],
  );
  next();
}

/** For every student feature: pending / rejected students only see their own status. */
export function requireVerified(req, res, next) {
  const { role, verification_status: status, rejection_reason: reason } = req.user;
  if (role === "admin" || status === "approved") return next();
  const code = status === "rejected" ? "VERIFICATION_REJECTED" : "VERIFICATION_PENDING";
  throw new HttpError(403, code, "Your registration is not approved yet.", status === "rejected" ? { rejectionReason: reason } : undefined);
}

export function requireAdmin(req, res, next) {
  if (req.user.role !== "admin") throw new HttpError(403, "FORBIDDEN", "Administrators only.");
  next();
}

/** Admins holding at least one of `keys` (super admins hold them all). Read on every request, so changes apply at once. */
export const requirePermission =
  (...keys) =>
  (req, res, next) => {
    requireAdmin(req, res, () => {});
    const held = permissionsOf(req.user);
    if (!keys.some((key) => held.includes(key))) throw new HttpError(403, "FORBIDDEN", "Your role doesn't allow this.");
    next();
  };

export function requireSuperAdmin(req, res, next) {
  if (!isSuperAdmin(req.user)) throw new HttpError(403, "FORBIDDEN", "Super admins only.");
  next();
}
