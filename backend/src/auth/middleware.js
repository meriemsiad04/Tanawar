/** Protect routes with these, in this order: requireAuth, then requireStudent (student-only features), then requireVerified or requireAdmin. */
import { query } from "../db.js";
import { HttpError } from "../http.js";
import { hashToken } from "./sessions.js";
import { assertNotBlocked, findUser, permissionsOf } from "./users.js";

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

/**
 * For features that only students use (Study With Me): admins work from the admin area instead.
 * requireVerified lets admins through, so put this one before it.
 */
export function requireStudent(req, res, next) {
  if (req.user.role !== "student") throw new HttpError(403, "FORBIDDEN", "Students only.");
  next();
}

/** An ACTIVE operator (an admin without an `operators` row, or one still invited, has no access). */
export function requireAdmin(req, res, next) {
  if (req.user.role !== "admin" || req.user.operator_status !== "active") {
    throw new HttpError(403, "FORBIDDEN", "Administrators only.");
  }
  next();
}

export const hasPermission = (user, key) => {
  const granted = permissionsOf(user);
  return granted.includes("*") || granted.includes(key);
};

/**
 * Use after requireAuth. The caller must be an active operator holding ANY of `keys`; permissions come from the
 * database on every request, so a change (or a suspension) applies on the very next call.
 */
export const requirePermission = (...keys) => (req, res, next) => {
  requireAdmin(req, res, () => {});
  if (!keys.some((k) => hasPermission(req.user, k))) {
    throw new HttpError(403, "FORBIDDEN", "You don't have permission to do this.", { permission: keys[0] });
  }
  next();
};

/** Only the super admin (operator management). */
export function requireSuperAdmin(req, res, next) {
  requireAdmin(req, res, () => {});
  if (req.user.operator_role !== "super_admin") throw new HttpError(403, "FORBIDDEN", "Only the super admin can do this.");
  next();
}
