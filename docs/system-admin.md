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

Code: `backend/src/system/` (one router, mounted first in `backend/src/app.js`) · schema: `backend/db/migrations/004_admin_system.sql`
(run it after `003_locations.sql`, before or after `seed.sql`) · tests: `backend/test/admin-system.test.js`.

| Route | Who | Notes |
| --- | --- | --- |
| `GET /admin/changelog?q=&category=&actor=&period=&page=&pageSize=` | every operator | Reads the view `admin_change_log`: `admin_activity_log` + registration reviews, student sanctions, session reviews already stored elsewhere. Bad filter values → 400. No write endpoint. |
| `GET /admin/operators` · `POST` · `PATCH /:id` · `POST /:id/suspend\|reactivate\|resend-invite` · `DELETE /:id` | read: every operator · write: super admin | As above. Suspending makes the next request answer 403 `ACCOUNT_SUSPENDED`; reactivating signs every old device out. Removing keeps the row (name stays in the log) and frees the e-mail. |
| `GET /admin/settings` · `PATCH` | read: every operator · write: super admin | 422 `INVALID_SETTING { field }`. One log entry per save listing only the fields whose value really changed. |
| `GET /admin/logins?q=&role=student\|operator&status=active\|signed_out\|expired&period=&user=&page=&pageSize=` | `accounts` permission | Sign-ins (`refresh_tokens`). Admins who aren't super admin only see students'. |
| `DELETE /admin/logins/:id` · `POST /admin/logins/sign-out-all { userId }` | `accounts` (+ `operators` for an operator's sign-ins) | Forced sign-out, logged as `login_revoked`. 409 `SELF_ACTION` for your own. |
| `POST /operator-invitations/check { token }` · `/accept { token, password }` | public, rate-limited | Accepting creates the admin account with a generated 12-digit matricule (`10…`, sign-in is by matricule) → `201 { matricule, token, user }`. The e-mail links to `/operator-invite#token=…` (**frontend page not built yet**). |
| `GET /platform/status` | public | `{ maintenanceMode, maintenanceMessage, registrationOpen, googleSignUp, acceptedDocuments, maxDocumentMb, supportEmail }` |

**Roles on every `/admin/*` route.** `adminRules` (`backend/src/system/permissions.js`) runs before all admin routers,
including `src/admin/*` and `src/sessions/admin.js`, which did not need to change. Rules by path:
`/registrations` → `registrations`; `/students` → reading open, writes need `accounts`; `/sessions` → `sessions`;
`/study`, `/study-rooms`, `/resources`, `/reports` → `content`; `/changelog` → `changelog`; `/logins` → `accounts`;
`/operators`, `/settings` → reading open, writes need `operators` / `settings`. Any other `/admin` route only needs an
operator. **Adding a new admin route?** Add its rule to `RULES` there.

**Who is super admin.** The `users_sync_operator` trigger gives every `role = 'admin'` account an `operators` row; the first
one (and every admin that existed when 004 ran) is `super_admin`, so the seeded `100000000001` is super admin.

**Logging your own admin actions.** Inside your transaction: `await logChange(db, req.user, { action, category, target, reason, changes })`
from `backend/src/system/activityLog.js`. The table is append-only for `tanawar_app`.

**Which settings are applied** (`backend/src/system/enforce.js`, before the feature routers): maintenance mode (students get
503 `MAINTENANCE`, operators keep access, sign-in stays open), closed registrations (403 `REGISTRATION_CLOSED`), instant
sessions off (403 `INSTANT_SESSIONS_DISABLED`), seat and duration caps on create/edit (422), Study With Me off (403
`STUDY_ROOMS_DISABLED` on writes under `/study-rooms`). Already read by their own features: `scheduledNeedApproval`
(= `require_session_approval`), `resourcesNeedReview`, and partly `maxResourceMb` and `maxRoomsPerDay` (see below). **Not applied yet**, because
the sign-up upload is parsed inside `src/auth/routes.js`: `googleSignUp`, `acceptedDocuments`, `maxDocumentMb` (also capped
at 5 MB by `verification_submissions_size_ck`), `maxVerificationAttempts`. See the checked list below.

## Not working yet (checked 2026-12-06)

Every setting was changed on a running server and its effect tried as a student. The backend tests all pass (87/87);
these are gaps, not failures. Left as is for now, on purpose.

**Settings that are saved and logged but change nothing:**
- `googleSignUp`, `acceptedDocuments`, `maxDocumentMb`, `maxVerificationAttempts`: sign-up (`backend/src/auth/`) never
  reads them; the document size is fixed at 5 MB (`backend/src/auth/documents.js`).
- `studyRoomsEnabled`, `maxRoomsPerDay`: there is no Study With Me backend yet (`/study-rooms` is a 404), so they only
  guard routes that don't exist.
- `maxResourceMb`: works below 10 MB only. Uploads are also capped at 10 MB in code (`MAX_BYTES` in
  `backend/src/sessions/resources.js`), so a value above 10 has no effect.

**Missing frontend:**
- `/operator-invite#token=…` page: invitations can be sent and the API accepts them, but the link in the e-mail opens
  nothing yet.
- Sign-ins list and forced sign-out (`/admin/logins`): API only, no admin page.
- No screen handles `MAINTENANCE`, `REGISTRATION_CLOSED`, `INSTANT_SESSIONS_DISABLED` specially, and nothing reads
  `/platform/status` yet.

**Suggested fix, when someone picks it up:** read the setting instead of the fixed value in `backend/src/auth/` and
`sessions/resources.js` (owned by teammates, so tell them first), and mark the two Study With Me settings
"not applied yet" on the settings page until that backend exists.
