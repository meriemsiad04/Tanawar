/** Reading users, and the `user` object the frontend expects (see docs/registration-verification.md). */
import { queryOne } from "../db.js";
import { ALL_PERMISSIONS } from "../admin/permissions.js";
import { HttpError } from "../http.js";

/** `where` is one of the fixed strings used in this folder, never user input; values go in `params`. */
export const findUser = (where, params) =>
  queryOne(
    `select u.id, u.public_id, u.matricule, u.full_name, u.email, u.password_hash, u.role, u.status,
            u.auth_provider, u.verification_status, u.email_verified_at,
            (select s.rejection_reason from verification_submissions s
              where s.user_id = u.id order by s.submitted_at desc, s.id desc limit 1) as rejection_reason,
            p.user_id is not null as profile_completed, d.name as field, p.level,
            o.role as operator_role, o.status as operator_status, o.permissions as operator_permissions
       from users u
       left join operators o on o.user_id = u.id
       left join user_profiles p on p.user_id = u.id
       left join departments d on d.id = p.department_id
      where u.deleted_at is null and ${where}`,
    params,
  );

export const publicUser = (u) => ({
  id: u.public_id, // never the internal numeric id
  matricule: u.matricule,
  fullName: u.full_name,
  email: u.email,
  role: u.role,
  authProvider: u.auth_provider,
  emailVerified: u.email_verified_at !== null,
  verificationStatus: u.verification_status,
  rejectionReason: u.verification_status === "rejected" ? u.rejection_reason : null,
  profileCompleted: u.profile_completed,
  ...(u.field && { field: u.field }),
  ...(u.level && { level: u.level }),
  ...(u.role === "admin" && { operatorRole: u.operator_role ?? null, permissions: permissionsOf(u) }),
});

/** What an operator may do, read fresh from the database on every request. Super admin: everything. */
export function permissionsOf(u) {
  if (u.role !== "admin" || u.operator_status !== "active") return [];
  return u.operator_role === "super_admin" ? ["*", ...ALL_PERMISSIONS] : (u.operator_permissions ?? []);
}

export function assertNotBlocked(user) {
  if (user.status === "suspended") throw new HttpError(403, "ACCOUNT_SUSPENDED", "This account has been suspended.");
  if (user.status === "banned") throw new HttpError(403, "ACCOUNT_BANNED", "This account has been banned.");
  // A suspended operator is signed out of everything at once (the frontend ends the session on this code).
  if (user.role === "admin" && user.operator_status === "suspended") {
    throw new HttpError(403, "ACCOUNT_SUSPENDED", "Your operator access has been suspended.");
  }
}
