# Operators: roles, permissions, invitations

Page `/admin/operators` (`src/pages/admin/OperatorsP.jsx`), client `src/services/adminSystemService.js`, backend
`backend/src/admin/operators.js`, catalog `backend/src/admin/permissions.js`, migration `backend/db/migrations/005_operators.sql`.
Tests: `backend/test/operators.test.js` (needs `TEST_DATABASE_URL`, migrations 001-005 and `seed.sql`).

## Model

An operator = a `users` row with `role = 'admin'` **plus** a row in `operators` (`role`: super_admin | admin | moderator,
`status`: active | invited | suspended, `permissions text[]`). An admin without an `operators` row has no access.
Exactly one super admin (unique index); it can't be edited, suspended, removed or demoted (API checks **and** DB triggers).
Operators sign in with their login id (matricule, from a sequence, shown in the invitation e-mail and on the accept page).

## Permissions (only keys that guard real endpoints)

| Key | Guards |
|---|---|
| `dashboard.view` | `GET /admin/overview`, `/admin/counts` |
| `analytics.view` | `GET /admin/study-rooms/analytics` |
| `notifications.view` | `GET /admin/notifications`, `/admin/counts` |
| `registrations.review` | `/admin/registrations/*`, the "to verify" student list |
| `students.view` / `students.manage` | `GET /admin/students*` / add, suspend, ban, reinstate, delete |
| `sessions.view` / `sessions.moderate` | `GET /admin/sessions*` / approve, reject, create, edit, cancel, remove participant |
| `resources.download` | admin download of session resources |
| `study.view` / `study.moderate` | study rooms read / close, reopen, warn, remove, notes |
| `reports.handle` | study room reports (list, resolve, dismiss) |
| `academics.manage` | `/admin/academics/*` |
| `changelog.view` | `GET /admin/changelog` |

Operator management is **not** assignable: super admin only. Prerequisites (`requires`) are added server-side
(`students.manage` ⇒ `students.view`). Modules with no admin endpoint yet (platform settings, community/connections,
classrooms, resource approval) have no permission: add one when the endpoint exists.
The catalog and role presets are served by `GET /admin/operators/permissions`; the UI has no copy.

## Enforcement

`requireAuth` loads the operator row on **every** request, so permission changes, suspension and removal apply on the next call.
`requirePermission(...keys)` (any-of) and `requireSuperAdmin` are in `auth/middleware.js`. A suspended operator gets
`403 ACCOUNT_SUSPENDED` (login) / their sessions are revoked (401); a removed one is soft-deleted (email and login id freed).

## API

`GET /admin/operators?q=&role=&status=` → `{ items, me, canManage, counts }` (any active operator; others' `permissions` are `null` unless super admin) ·
`GET /admin/operators/permissions` · `POST /admin/operators { fullName, email, role, permissions? }` (409 `EMAIL_TAKEN`, 422 `INVALID_ROLE`) ·
`PATCH /:id { fullName?, role?, permissions? }` (role change without permissions ⇒ role defaults) · `POST /:id/suspend { reason ≥ 10 }` · `/reactivate` ·
`/resend-invite` (old link dies) · `DELETE /:id`. Errors: 403 `FORBIDDEN`, 409 `SELF_ACTION`, `SUPER_ADMIN_PROTECTED`, `INVALID_TRANSITION`.
Public: `POST /operator-invitations/lookup { token }`, `/accept { token, password }` (link valid 7 days, once; token stored hashed).

## Audit log

`admin_audit_log` (append-only for the API role), written in the same transaction; read by `GET /admin/changelog`
(`changelog.view`). Operator actions are logged today: invited, activated, role / permissions changed, renamed, suspended, reactivated,
removed, invitation resent / revoked. Student, session and settings actions are not written to it yet (add `audit(db, req.user, …)`).
