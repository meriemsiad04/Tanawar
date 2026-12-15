# Admin · System (change log, operators, settings)

The "System" group of the admin sidebar. Client: `src/services/adminSystemService.js` (contract in its header comment),
pages `src/pages/admin/ChangelogP.jsx`, `OperatorsP.jsx`, `AdminSettingP.jsx`.

| Route | Page | Who can write |
| --- | --- | --- |
| `/admin/changelog` | Read-only log of every operator action | nobody (server writes it) |
| `/admin/operators` | Admin accounts, roles, invitations | super admin |
| `/admin/settings` | Platform settings | super admin |

## Roles

`super_admin` · `admin` · `moderator`. The permission table is `PERMISSIONS` in the service and is shown on the
Operators page. The server must enforce it on **every** `/admin/*` endpoint; the client only hides buttons.
`GET /admin/operators` returns `me` (the caller's operator id) so the client knows the caller's role.

## Change log

`GET /admin/changelog?q=&category=&actor=&period=&page=&pageSize=` → `{ items, total, page, pageSize, facets: { actors } }`, newest first.

```
ChangeEntry = { id, at, actor: { id, name }, action, category: "students"|"sessions"|"operators"|"settings",
                target: { type: "student"|"session"|"operator", id, label } | null,
                reason, changes: [{ field, label, from, to }] | null }
```

- The server writes an entry **in the same transaction** as each change. Entries are append-only: no update/delete endpoint.
- `action` values are listed in `CHANGE_ACTIONS`; unknown actions are still shown (generic icon), never hidden.
- For settings, one entry per save listing every changed field with display values (`from` / `to`).
- `period` is a number of days (1, 7, 30, 90). `q` matches actor, target label, reason and changed field labels.

## Operators

> Superseded by `docs/operators.md` (granular permissions, real backend). The table below is the original contract.

| Endpoint | Notes |
| --- | --- |
| `POST /admin/operators { fullName, email, role }` | Creates `status: "invited"` and emails a set-password link. 409 `EMAIL_TAKEN`. |
| `PATCH /admin/operators/:id { role }` | |
| `POST /admin/operators/:id/suspend { reason }` | reason ≥ 10 chars. Ends their sessions at once. |
| `POST /admin/operators/:id/reactivate` | suspended only |
| `POST /admin/operators/:id/resend-invite` | invited only; invalidates the previous link |
| `DELETE /admin/operators/:id` | revokes an invitation or removes access; past log entries keep the actor's name |

Server rules: super admin only (403 `FORBIDDEN`); 409 `SELF_ACTION` on the caller's own account; 409 `LAST_SUPER_ADMIN`
if the change would leave no active super admin; 409 `INVALID_TRANSITION` when the status no longer allows the action.
A suspended or removed operator's token must stop working immediately (403 on the next call).

## Settings

`GET /admin/settings` → `{ values, updatedAt, updatedBy }`; `PATCH /admin/settings { …changed keys }` → same shape.

Keys, types, ranges and defaults are `SETTINGS_SECTIONS` in the service. Defaults equal today's behaviour, so a missing
key means "unchanged". The server validates the same ranges (422 `INVALID_SETTING { field }`) and **applies** the
settings itself: registration open/closed and Google sign-up, accepted documents and max size, verification attempts,
session approval / instant sessions / seat and duration caps, Study With Me on/off and rooms per day, resource size and
review, maintenance mode (students get 503 + the message; admins keep access) and the support email.

## Dev stand-in

Without `VITE_API_URL` (and in `DEMO_MODE`), operators, settings and their log entries live in localStorage
(`tanawar.demoSystem`). The demo admin is the only seeded operator. The change log also merges the student actions
recorded by `demoRegistry` and the session actions from `sessionsService.DEMO_SESSION_ADMIN`. Saved settings are **not**
applied to the app in demo mode; the page says so.

## Backend (built)

Operators, invitations, roles/permissions and the change log: `backend/src/admin/` (`operators.js`, `permissions.js`,
`changelog.js`, `audit.js`), schema `005_operators.sql`, tests `operators.test.js`. Platform settings, the rules they
switch on and sign-ins: `backend/src/system/` (one router, mounted first in `backend/src/app.js`), schema
`007_platform_settings.sql`, tests `admin-system.test.js`.

| Route | Who | Notes |
| --- | --- | --- |
| `GET /admin/settings` · `PATCH` | read: any active operator · write: super admin | 422 `INVALID_SETTING { field }`. One change-log entry (`settings_updated`) per save, listing only the fields whose value really changed. |
| `GET /admin/logins?q=&role=student\|operator&status=active\|signed_out\|expired&period=&user=&page=&pageSize=` | `students.manage` | Sign-ins (`refresh_tokens`). Operators other than the super admin only see students'. |
| `DELETE /admin/logins/:id` · `POST /admin/logins/sign-out-all { userId }` | `students.manage` (+ super admin for an operator's sign-ins) | Forced sign-out, logged as `login_revoked`. 409 `SELF_ACTION` for your own. |
| `GET /platform/status` | public | `{ maintenanceMode, maintenanceMessage, registrationOpen, googleSignUp, acceptedDocuments, maxDocumentMb, supportEmail }` |

**Which settings are applied** (`backend/src/system/enforce.js`, before the feature routers): maintenance mode (students get
503 `MAINTENANCE`, operators keep access, sign-in stays open), closed registrations (403 `REGISTRATION_CLOSED`), instant
sessions off (403 `INSTANT_SESSIONS_DISABLED`), seat and duration caps on create/edit (422), Study With Me off (403
`STUDY_ROOMS_DISABLED` on writes under `/study-rooms`). Read by their own features: `scheduledNeedApproval`
(= `require_session_approval`), `resourcesNeedReview`, `maxRoomsPerDay` and, below 10 MB, `maxResourceMb`.
If the settings can't be read (migration 007 not applied), requests go through without these rules and the API logs it.

## Applied settings

All the settings are applied now:
- `googleSignUp`: creating an account with Google is refused (signing in with an existing Google account still works).
- `acceptedDocuments`, `maxDocumentMb`: checked at sign-up and resubmission (`backend/src/auth/documents.js`); the sign-up
  form only offers the accepted types and shows the limit (`/platform/status`). Migration 007 lets documents go up to 20 MB.
- `maxVerificationAttempts`: the sign-up counts as the first attempt; resubmitting past the limit → `403 TOO_MANY_ATTEMPTS`.
- `maxResourceMb`: up to 50 MB (the upload limit follows the setting's maximum; the database applies the setting).
- Maintenance mode: students see a maintenance screen (`Components/sharedC/PlatformGate.jsx`), operators keep working.
- Closed registrations: the sign-up pop-up says so. The Help page shows the support e-mail.

Pages: `/accept-invite#token=…` (invited operators choose a password) and `/admin/logins` (sign-ins, forced sign-out).
