# Tanawar API

Node 22 + Express + PostgreSQL: authentication, account & security, student profiles and settings, study sessions,
For you, friends and suggestions, notifications, Study With Me, and the admin area (registrations, students, sessions,
study rooms, academics, announcements, feedback, analytics, operators, change log, platform settings).

## First run

1. Create the database once: follow `db/README.md` → Install.
2. In this folder:

```bash
npm install
cp .env.example .env     # then put your tanawar_app password in DATABASE_URL
npm run dev              # http://localhost:8000/api
```

3. Point the frontend at it: create `.env.local` in the project root with
   `VITE_API_URL=http://localhost:8000/api`, then restart `npm run dev` there.

Only sign-in and sign-up exist so far, so other pages that call the API will show errors.
Delete `.env.local` to go back to the in-browser demo.

## Routes

| Route | What it does |
|---|---|
| `POST /api/auth/register` | multipart sign-up with the verification document → pending account + token |
| `POST /api/auth/login` | `{ matricule, password }` → `{ token, user }` |
| `POST /api/auth/google` | `{ idToken }` (needs `GOOGLE_CLIENT_ID` and `APP_SECRET`) |
| `POST /api/auth/verify-email` | `{ token }` from the e-mail link |
| `POST /api/auth/forgot-password` | `{ identifier }` (matricule or e-mail) → `204` always; e-mails a `/reset-password#token=…` link (30 min, once) |
| `POST /api/auth/reset-password` | `{ token, password }` → `204`; every device is signed out. `400 INVALID_TOKEN` |
| `GET /api/platform/status` | public: maintenance, open registrations, accepted documents, limits, support e-mail (Admin > Settings) |
| `POST /api/reports` | approved students: `{ targetType: student\|session\|resource, targetId, reason, details? }` → `201`. `409 ALREADY_REPORTED` |
| `GET /api/announcements` · `POST /api/feedback` · `GET /api/feedback/mine` | students: published announcements for them · send feedback (Help page) · their messages with the team's replies |
| `GET /api/admin/reports` · `POST /api/admin/reports/:id/resolve\|dismiss` | the moderation queue (`reports.handle`), see `src/moderation/reports.js` |
| `GET /api/admin/resources` · `POST …/:id/approve\|reject` · `DELETE …/:id` | resource moderation (`sessions.view` / `sessions.moderate`), see `src/moderation/resources.js` |
| `POST /api/admin/sessions/:id/notes` · `POST …/reports/:reportId/resolve\|dismiss` | internal notes on a session (migration 009) and its reports |
| `GET /api/admin/logins` · `DELETE …/:id` · `POST …/sign-out-all` | sign-ins and forced sign-out (`students.manage`), see `src/system/logins.js` |
| `POST /api/auth/resend-verification` | sends a new link (signed in) |
| `GET /api/auth/me` | the signed-in user |
| `POST /api/auth/logout` · `/logout-all` | revoke this token · every token |
| `PUT /api/auth/me/password` | `{ currentPassword, newPassword }` → `204`; signs out every other device |
| `PUT /api/auth/me/email` | `{ email, currentPassword }` → the user + `pendingEmail`; e-mails a confirmation link to the new address |
| `GET /api/auth/sessions` | signed-in devices → `[{ id, device, browser, os, location, lastActiveAt, createdAt, current }]` |
| `DELETE /api/auth/sessions/:id` | sign that device out → `204` |
| `GET /api/students/me/export` | everything stored about me, as a JSON file |
| `POST /api/students/me/deactivate` | `{ currentPassword?, confirm: true }` → `204`; signing in again reactivates |
| `DELETE /api/students/me` | `{ currentPassword?, confirm: "DELETE" }` → `204`; permanent |
| `POST /api/sessions` | create a session (approved students); the creator becomes its host → `201` the session |
| `PATCH /api/sessions/:id` | host only: edit the session (only the fields sent change) → the session |
| `DELETE /api/sessions/:id` | host only: delete (cancel) the session → `204` |
| `GET /api/sessions/:id/participants` | host only: who joined → `[{ id, name, joinedAt }]` |
| `DELETE /api/sessions/:id/participants/:userId` | host only: remove a participant → `204` |
| `POST /api/sessions/:id/join` | join a public session at once → `204` |
| `POST /api/sessions/:id/leave` | leave a session you joined → `204` |
| `POST /api/sessions/:id/join-requests` | `{ message? }` ask to join a private session → `204` |
| `DELETE /api/sessions/:id/join-requests` | cancel your pending request → `204` |
| `GET /api/sessions/join-requests` | host: pending requests on your sessions |
| `GET /api/sessions/for-you` | approved students: the sessions you can join, ranked for you, with `score` and `reasons` (see For you) |
| `POST /api/join-requests/:id/approve` · `/decline` | host: accept or decline a request → `204` |
| `GET /api/students/me/modules` | my strong modules, then my favorite ones → `[{ code, name, publishedSessions }]` |
| `GET /api/students/me/suggestions` | up to 50 students to befriend, best first (see Suggestions) |
| `GET /api/students/me/friends` | accepted connections → `[{ id, fullName, major, level, rating, ratingCount, verified, avatarUrl }]` |
| `POST /api/students/:id/friend-requests` | send a friend request, or accept theirs if they already asked → `204` |
| `GET /api/students/me/profile` | your profile → `{ fullName, major, level, avatarUrl, birthdate, bio, strongModules, spokenLanguages, memberSince }`; `404 PROFILE_NOT_FOUND` before the first-login setup |
| `PUT /api/students/me/profile` | create or update your profile (approved students): `{ fullName, major, level, birthdate, bio, strongModules, spokenLanguages?, avatarUrl }` → the saved profile with `memberSince` (`spokenLanguages`: up to 8, absent = unchanged) |
| `GET /api/students/me/settings` · `PUT` | your preferences (appearance, learning, notifications, privacy; shape in `docs/settings.md`) · save the whole object → the saved object |
| `GET /api/students/me/attendance?from=YYYY-MM-DD` | sessions you attended per day (profile heatmap) → `[{ date, count, minutes, sessions: [{ id, title }] }]` |
| `GET /api/admin/overview?days=7\|30\|90` | admin only: the dashboard statistics, charts, pending work and recent activity (`docs/admin-dashboard.md`) |
| `GET /api/admin/counts` | admin only: pending registrations and session approvals (navbar badges) |
| `GET /api/admin/study-rooms/overview` · `/analytics?days=` · `/reports?status=` · `/` · `/:id` | admin only: Study With Me rooms, reports and charts (`docs/study-with-me-admin.md`) |
| `POST /api/admin/study-rooms/:id/close` · `reopen` · `notes` | admins: close a room (ends every sitting) / reopen it / add an internal note |
| `POST /api/admin/study-rooms/:id/participants/:studentId/remove` · `warn` | admins: remove a student from the room / warn them (`{ reason }`) |
| `GET /api/admin/academics` · `POST/PATCH/DELETE /api/admin/academics/{faculties,departments,modules,locations}` · `PUT .../curriculum` | admin only: faculties, majors, modules + levels, curriculum, rooms (`docs/academic-management.md`) |
| `GET /api/catalog` | any signed-in user: the active majors, modules per level, curriculum and rooms the forms offer |
| `POST /api/admin/study-rooms/:id/reports/:reportId/resolve` · `dismiss` | admins: decide a report (`{ note? }`) |
| `POST /api/study-rooms/:id/report` | students: report a room or one of its students (`{ reason, details?, studentId? }`) |
| `GET /api/students/me/verification` · `POST` | your verification status · resubmit after a rejection (multipart, as sign-up) |
| `POST /api/admin/students/:id/suspend` · `ban` · `reinstate` | admins: block or unblock a student (`{ reason }`) |
| `POST /api/admin/students` | admins: add a verified student (`{ fullName, matricule, email }`) → `{ id, password }`, shown once |
| `DELETE /api/admin/students/:id` | admins: delete a student's account (not while suspended or banned) |
| `GET /api/admin/students` · `/:id` | admin only: student directory with the verification tabs, and one profile (`docs/student-management.md`) |
| `GET /api/admin/registrations/:id/document` | admin only: the submitted file (every access is logged) |
| `POST /api/admin/registrations/:id/approve` · `/reject` | admin only: `{ reason }`; a rejection e-mails the student |
| `GET /api/admin/notifications` | admin only: newest verification submissions and new sessions (the admin bell) |

## Suggestions

`/students/me/modules`, `/me/suggestions`, `/me/friends` and `/:id/friend-requests` are for approved students only
(admins → `403 STUDENTS_ONLY`). The check is on each of these routes, not on the whole router, so the other
`/students` routes (`src/students/people.js`) are not affected.

`GET /students/me/suggestions` → `[{ id, fullName, major, level, rating, ratingCount, verified, avatarUrl, modules: [code], friendStatus, mutualFriends }]`.
"Modules" are a student's strong modules (profile) and favorite modules (settings). Suggested: approved, active
students with a profile, except me, anyone I already have a connection row with (friends, pending either way, or
declined), anyone whose `profile_visibility` isn't `everyone`, and anyone whose `friend_requests` setting would refuse
my request (`nobody`, or `sameMajor` with another department). Score, same as `rankSuggestions()` in the frontend:
10 per shared module, +3 per mutual friend (`mutualFriends`: accepted friends of both; a pending request doesn't
count), +4 same department, +2 same level, + rating / 5.

`POST /students/:id/friend-requests` (`id` = the student's public id) calls `send_connection_request()`: it notifies them,
or accepts their pending request to me. Errors: `404 STUDENT_NOT_FOUND`, `400 CANNOT_CONNECT_TO_SELF`,
`403 FRIEND_REQUESTS_NOT_ALLOWED`, `409 CONNECTION_ALREADY_EXISTS`, `429 RATE_LIMITED` (30 per 15 minutes).

## For you

`GET /api/sessions/for-you` (approved students; admins → `403 STUDENTS_ONLY`) → the same session JSON as `GET /sessions`,
plus `score` and `reasons`. It starts from the sessions you can see (`listVisibleSessions()`: hosts from your own
department, sessions you joined, sessions created by an admin), keeps the approved and live ones, drops the ones you
host, and ranks them with `recommendSessions()` (`src/sessions/recommend.js`, also used by the frontend demo).
Best score first, then the soonest.

| Signal | Points | Reason |
|---|---|---|
| the session's module is one of your modules (strong or favorite) | +3 | `Your module` |
| the session's level is yours | +2 | `Level L3` |
| the host is your friend | +2 | `From a friend` |
| the host shares at least one of your modules | +1 | `Shares your modules` |
| seats left | +1 | `Spots available` |

**Test data.** `db/seed_for_you.sql` (dev only, rerunnable: it deletes its own accounts first) adds 4 approved students,
all in Informatique so they see each other's sessions, password `demo1234`: Amina `209999000001` (L3, BDD, GL),
Bilal `209999000002` (L3, RES), Chahra `209999000003` (M1, IA), Dris `209999000004` (L2, SDD, favorite RES).
Amina-Bilal and Bilal-Chahra are friends. Sessions: **Test 1** (Bilal, BDD L3, online), **Test 2** (Chahra, IA M1,
Amphi A, 1 seat, taken by Dris), **Test 3** (Dris, RES L3, private). From `backend/`:

~~~bash
psql -h localhost -U tanawar_owner -d tanawar -f db/seed_for_you.sql
psql -h localhost -U tanawar_owner -d tanawar -c "delete from tanawar.users where matricule like '2099990000%'"  # remove it
~~~

Expected For you order (the seed's own sessions are ranked in between):

| Account | Order (score) |
|---|---|
| Amina | Test 1 (8), Test 3 (3), Test 2 (0) |
| Bilal | Test 3 (7), Test 2 (2) |
| Chahra | Test 1 (3), Test 3 (1) |
| Dris | Test 1 (2), Test 2 (0) |

Suggestions: Amina sees Chahra with 1 mutual friend (Bilal) and Dris with 0.
`test/for-you.test.js` and `test/mutual-friends.test.js` load this file and remove it at the end; they need
`TEST_DATABASE_URL` and `TEST_OWNER_DATABASE_URL` (the owner role).

## Account & security

Contract: header of `src/services/accountService.js` and `docs/settings.md`. Code: `src/account/`.

- **Who is asking**: email, password, deactivate and delete need the current password (`401 WRONG_PASSWORD`).
  Google accounts have none: their sign-in on this device must be less than 10 minutes old, else `403 REAUTH_REQUIRED`.
  Each of these is limited to 10 tries per 15 minutes per user (`429 RATE_LIMITED`).
- **Password**: same rules as sign-up (`422 { fields: { newPassword } }`). Every other device is signed out. Google → `409 GOOGLE_ACCOUNT`.
- **Email**: nothing changes until the link sent to the new address is opened. It goes to the same `/verify-email` page as
  sign-up (`POST /auth/verify-email` looks at the token's purpose). The old address gets a notice. `409 EMAIL_TAKEN`.
  Without `SMTP_URL` both e-mails are printed in the terminal.
- **Export**: 5 per hour. No password hashes, token hashes or file storage keys.
- **Deactivate** (`deactivate_account()`): hidden, every device signed out, Study With Me sitting closed.
- **Delete** (`delete_account()`, route in `src/students/account.js`): upcoming hosted sessions cancelled (participants
  notified), personal data erased, the account row anonymized ("Deleted user"), then the verification documents and
  photo are deleted from disk. A suspended or banned account can't be deleted (`409 ACCOUNT_BLOCKED`).

## Sessions

`POST /api/sessions` takes what the Create Session form sends:

| Field | Rule |
|---|---|
| `type` | `instant` (starts now) or `scheduled` (needs `startsAt` in the future) |
| `title` | 3–100 characters |
| `description` | 1–500 characters |
| `level` + `module` | a module name taught at that level (`module_levels`) |
| `seats` | 1–200 participants, the host not counted |
| `duration` (or `durationMin`) | 15–480 minutes; scheduled sessions default to 60 (the form has no field for it yet) |
| `mode` | `online` + `meetingLink` (http/https) or `onsite` + `location` (a name from `locations`) |
| `visibility` | `public` (join at once) or `private` (join requests), default `public` |

Wrong fields → `422 { fields: { name: message } }`. A host already running a session at that time → `409 SESSION_OVERLAP`.
The client never chooses the status: instant → `approved`; scheduled → `pending` if the admin setting
`platform_settings.require_session_approval` is on, else `approved` (the default).

Statuses: stored `pending | approved | rejected | cancelled | completed`; the API shows an approved session as
`active` while it runs and `completed` once it has ended. The server also stores it as `completed` within
5 minutes (`src/sessions/completion.js` runs `complete_finished_sessions()` at startup and every 5 minutes). Participants are in `session_members`
(seats enforced by a trigger), private-session requests in `join_requests` (`pending | accepted | rejected | cancelled`).

### What the host can do

The student who creates a session is its host. Someone else trying these gets `403 NOT_SESSION_HOST`;
an unknown session id gets `404 SESSION_NOT_FOUND`. A cancelled, rejected, completed or already ended session
can't be changed any more: `409 SESSION_IS_CLOSED` (the host can still list its participants).

- **Edit** (`PATCH`): `title`, `description`, `seats`, `visibility`, `mode` + `meetingLink` / `location`, `duration`,
  and `startsAt` (scheduled sessions that haven't started yet). Same rules as when creating. `type`, `module` and
  `level` can't be changed. Seats can't go below the participants already in (`422`, field `seats`).
  A private session with pending join requests can't become public until the host answers them
  (`409 PENDING_JOIN_REQUESTS`). Moving it onto another of the host's sessions → `409 SESSION_OVERLAP`.
- **Delete** (`DELETE`): nothing is erased. The session becomes `cancelled`, its pending join requests are cancelled
  and every participant gets a `session_cancelled` notification (`cancel_session()` in `002_functions.sql`).
- **Remove a participant**: `userId` is the student's public id (from the participants list). Their seat is freed.
  Not in the session → `404 PARTICIPANT_NOT_FOUND`.

### Joining

- **Public session**: `POST /sessions/:id/join` puts the student in at once (no approval).
- **Private session**: `/join` answers `403 SESSION_IS_PRIVATE`. The student sends `POST /sessions/:id/join-requests`
  (optional `message`, up to 500 characters); the host gets a `join_request_received` notification and sees the request in
  `GET /sessions/join-requests` → `[{ id, sessionId, sessionTitle, message, at, student: { id, fullName, major, level, avatarUrl } }]`.
  The host answers with `POST /join-requests/:id/approve` (the student becomes a participant) or `/decline`; the student
  gets a `join_request_accepted` / `join_request_rejected` notification. The student can cancel a pending request with
  `DELETE /sessions/:id/join-requests`. One pending request per student per session (`409 REQUEST_ALREADY_PENDING`).
- **Leave**: `POST /sessions/:id/leave` frees the seat (calling it twice is fine). A session that is over or cancelled
  can't be left (`409 SESSION_IS_CLOSED`): it stays on the student's history. The host can't leave (`400 HOST_CANNOT_LEAVE`).
- Errors come with a readable `message`: `409 SESSION_FULL` (no seat left, also when the host accepts a request; the
  request then stays pending), `409 SESSION_NOT_OPEN` (not approved yet, over or cancelled), `409 ALREADY_JOINED`,
  `400 HOST_CANNOT_JOIN`. Seats are counted by the `session_members` trigger, so two students can never take the last seat.
- **Full sessions**: once every seat is taken, the session is closed to new students, public or private: `/join` and
  `/join-requests` both answer `409 SESSION_FULL` (a refused request is not stored and the host is not notified).
  It opens again by itself as soon as a participant leaves or the host removes one. Every session object has
  `full` (true/false) and `seatsLeft` (0 when full) so the frontend can show it.

## E-mail verification

Email sign-ups get a link (valid 30 minutes, single use). With `SMTP_URL` empty, the message is
**printed in the API terminal**: copy the link into your browser. Confirming the address does not
block or grant access; admin approval is still the gate.

## Layout

```
src/server.js         starts the app
src/app.js            Express setup and route mounting
src/auth/routes.js    the endpoints above: start reading here
src/auth/middleware.js  requireAuth, requireVerified, requireAdmin (use them on new routes)
src/auth/sessions.js  tokens (only their SHA-256 hash is stored)
src/auth/documents.js upload checks and private storage
src/sessions/routes.js  POST /sessions, the host actions, joining and join requests
src/sessions/validate.js  the Create / Edit Session field rules
src/sessions/sessions.js  reading a session and the JSON the frontend expects
```

A token lasts 30 days. The `refresh_tokens` table holds these session tokens (one row per
signed-in device); there is no separate access/refresh pair.

## Tests

They create accounts, so run them on a throwaway database with the migrations and `seed.sql`:

```bash
TEST_DATABASE_URL=postgres://tanawar_app:PASSWORD@localhost:5432/tanawar_test npm test
```

## Hosting (free: Render + Supabase)

- **Database:** a Supabase project. Create the roles and schema as in `000_setup.sql` (as `postgres`, plus
  `grant tanawar_owner to postgres`), then run migrations 001–010 with `psql` as `tanawar_owner` through the session
  pooler (`aws-1-<region>.pooler.supabase.com:5432`, user `tanawar_owner.<project-ref>`). No `seed.sql` in production.
- **API and website:** `render.yaml` (Render → New → Blueprint). The API runs with `FILE_STORAGE=database` (no disk on
  the free plan), `TRUST_PROXY=1`, and `DATABASE_CA_CERT` = Supabase's CA certificate (verified TLS).
- **First admin:** `ADMIN_MATRICULE=… ADMIN_NAME=… ADMIN_EMAIL=… ADMIN_PASSWORD=… DATABASE_URL=… DATABASE_CA_CERT="$(cat prod-ca-2021.crt)" node scripts/create-admin.js`
- The free API sleeps after 15 minutes without visits; the first request then takes about a minute. Open the site a
  few minutes before a demo. A Supabase free project pauses after 7 days without any request; resume it from the dashboard.

## Not done yet

Re-encoding uploaded images (to strip EXIF/GPS data). Translations (the UI is English only).
Before deploying behind a proxy, set Express `trust proxy` so rate limits see real client IPs.

## Study With Me (student side)

Contract, timing rules and response shapes: `docs/study-with-me.md`. Every route needs a signed-in student whose
registration is approved (401 `UNAUTHENTICATED`, 403 `VERIFICATION_PENDING | VERIFICATION_REJECTED |
ACCOUNT_SUSPENDED | ACCOUNT_BANNED`). Admins get 403 `FORBIDDEN`: they will use `/admin/study-rooms` (Phase 2).

| Route | What it does |
|---|---|
| `GET /api/study-rooms` | rooms not archived and studied in during the last 24 h, most active first → `{ serverTime, myActiveRoomId, rooms }` |
| `POST /api/study-rooms` | `{ title, module, description? }` → `201 { serverTime, room }` (does not join). 422 `VALIDATION_ERROR { fields }`, 429 `ROOM_LIMIT` (`platform_settings.max_study_rooms_per_day`, default 3 per 24 h) |
| `GET /api/study-rooms/me/stats` | today, week (from Monday), total, longest sitting, best day, sittings, streak, last 7 days |
| `GET /api/study-rooms/:id` | the room, everyone who studied there (all active + top 50) and `me`. 404 `ROOM_NOT_FOUND` |
| `POST /api/study-rooms/:id/join` | opens a sitting, or continues the current one; ends a sitting in another room first (`switched`) |
| `POST /api/study-rooms/:id/leave` | ends the sitting (`left`). Idempotent |
| `POST /api/study-rooms/:id/heartbeat` | every 20 s → `{ serverTime, inRoom: true }`, or 409 `NOT_IN_ROOM` |

**Timing.** The database clock is the only clock: the client never sends a time. Each response runs in one
transaction (`withTransaction` in `src/db.js`), so `serverTime` and every duration in it come from the same `now()`.
Sittings are read through the view `study_sittings_effective`, so a sitting with no heartbeat for 90 s has ended at
its last heartbeat everywhere, at once. Days are calendar days in Africa/Algiers; a sitting that crosses midnight is
split between the two days (`study_daily_seconds()`). The rules that must hold under concurrency (one open sitting
per student, rooms per day) are enforced in the database (`002_functions.sql`).

**Jobs** (started by `server.js`): `expire_stale_sittings()` every 30 s and `archive_idle_study_rooms()` every hour.
They only store what the endpoints already show, so nothing is wrong if one is late.

~~~
src/studyRooms/routes.js    the endpoints above: start reading here
src/studyRooms/rooms.js     queries and the RoomSummary / RoomDetail / MyStudyStats objects
src/studyRooms/validate.js  the "Open a study room" fields
src/studyRooms/jobs.js      the two background jobs
~~~

**Tests.** `test/study-rooms.test.js` (access, validation, limit, response shapes) needs `TEST_DATABASE_URL`.
`test/study-rooms-timing.test.js` (expiry at the last heartbeat, late heartbeat, concurrent joins, midnight split,
archiving) also needs `TEST_OWNER_DATABASE_URL`: the same database as `tanawar_owner`, because it moves sittings into
the past, which the triggers refuse to the API role. Neither test waits on real time. Create the test database once:

~~~bash
cd db
sudo -u postgres createdb tanawar_test
sudo -u postgres psql -d tanawar_test -v owner_password='x' -v app_password='x' < migrations/000_setup.sql  # "role already exists" x2 is expected
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/001_schema.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/002_functions.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/003_catalog.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/004_study_rooms_admin.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/005_operators.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/006_announcements_feedback.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/007_platform_settings.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/008_spoken_languages.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f migrations/009_moderation.sql
psql -h localhost -U tanawar_owner -d tanawar_test -f seed.sql
~~~

**Not done yet** (next phases): the admin side (`docs/study-with-me-admin.md`: overview, rooms, analytics, reports,
close / reopen, remove / warn, notes, audit events), the privacy option `learning.studyWithMe.showInRanking`,
notifications, the on/off platform setting, avatar URLs (always `null` for now), and a push channel (SSE or WebSocket)
to replace polling.
### Completed sessions and attendance (profile heatmap)

`GET /api/students/me/attendance?from=YYYY-MM-DD` (default: the last year) lists, per day, the sessions the signed-in
student attended: they joined it (or were accepted into a private one) and it has ended. Cancelled sessions and the
student's own hosted sessions don't count. `minutes` is the time spent: from the start (or from when they joined, if
later) to the end. The day is the start date in Algeria's time zone (`Africa/Algiers`). The profile's "Attended" stat
adds up `count`; the heatmap colours a day by its `minutes` (more time = darker).

Editing: the form always sends `startsAt`. If it is the session's current start (to the minute), it is ignored, so
instant and already started sessions can be edited.
