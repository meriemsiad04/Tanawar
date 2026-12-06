/**
 * Operator roles and what each may do: the server side of PERMISSIONS in src/services/adminSystemService.js.
 *
 * `adminRules` runs before EVERY /admin/* route (also the ones in src/admin/ and src/sessions/admin.js), so the
 * role table is enforced in one place without changing those routers: they keep their own requireAuth + requireAdmin.
 */
import { requireAdmin, requireAuth } from "../auth/middleware.js";
import { queryOne } from "../db.js";
import { HttpError } from "../http.js";

export const ROLES = ["super_admin", "admin", "moderator"];

export const ROLE_LABELS = { super_admin: "Super admin", admin: "Administrator", moderator: "Moderator" };

/** Same keys and roles as the frontend table (it shows this on the Operators page). */
export const PERMISSIONS = {
  registrations: ["super_admin", "admin"],
  accounts: ["super_admin", "admin"],
  sessions: ["super_admin", "admin", "moderator"],
  content: ["super_admin", "admin", "moderator"],
  changelog: ["super_admin", "admin", "moderator"],
  operators: ["super_admin"],
  settings: ["super_admin"],
};

export const can = (role, permission) => Boolean(PERMISSIONS[permission]?.includes(role));

/**
 * Which permission a request under /admin needs (null = any operator).
 * Reading lists stays open to every operator where the page needs it (e.g. a moderator handling a report opens the
 * student's profile); changing things needs the permission. Unknown /admin routes only need an operator.
 */
const RULES = [
  [/^\/registrations(\/|$)/, () => "registrations"],
  [/^\/students(\/|$)/, (method) => (method === "GET" ? null : "accounts")],
  [/^\/sessions(\/|$)/, () => "sessions"],
  [/^\/(study|study-rooms|resources|reports)(\/|$)/, () => "content"],
  [/^\/changelog(\/|$)/, () => "changelog"],
  [/^\/logins(\/|$)/, () => "accounts"],
  [/^\/operators(\/|$)/, (method) => (method === "GET" ? null : "operators")],
  [/^\/settings(\/|$)/, (method) => (method === "GET" ? null : "settings")],
];

export function permissionFor(method, path) {
  const rule = RULES.find(([pattern]) => pattern.test(path));
  return rule ? rule[1](method) : null;
}

export const forbidden = () => new HttpError(403, "FORBIDDEN", "Your operator role does not allow this.");

/** The caller's operator role, or null (not staff, or no operators row). */
export async function operatorRole(userId) {
  const row = await queryOne("select role from operators where user_id = $1", [userId]);
  return row?.role ?? null;
}

/** Mounted on /admin. Sets req.operator = { role }. */
export async function adminRules(req, res, next) {
  if (!req.user) await requireAuth(req, res, () => {});
  requireAdmin(req, res, () => {});
  const role = await operatorRole(req.user.id);
  if (!role) throw forbidden();
  req.operator = { role };
  const needed = permissionFor(req.method, req.path);
  if (needed && !can(role, needed)) throw forbidden();
  next();
}

/** For a route that needs one more permission than its path rule (e.g. acting on an operator's login). */
export function assertCan(req, permission) {
  if (!can(req.operator?.role, permission)) throw forbidden();
}
