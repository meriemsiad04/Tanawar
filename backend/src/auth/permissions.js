/**
 * What an admin may do. Super admins may do everything; moderators only what a super admin switched on
 * (platform_settings.moderator_permissions). Managing operators and these rights is never grantable.
 * Keep the keys in step with src/services/permissions.js and migration 004.
 */
export const GRANTABLE = ["registrations", "add_students", "accounts", "delete_students", "sessions", "content", "changelog"];

export const isSuperAdmin = (user) => user.role === "admin" && user.admin_role === "super_admin";

/** The rights this admin has now. `user` is a row from findUser(). */
export const permissionsOf = (user) =>
  isSuperAdmin(user) ? GRANTABLE : GRANTABLE.filter((p) => user.moderator_permissions?.includes(p));
