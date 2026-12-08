# Tanawar API

Node 22 + Express + PostgreSQL. So far: **authentication**, **account & security**, **study sessions** and **student suggestions / friend requests**.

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
| `POST /api/join-requests/:id/approve` · `/decline` | host: accept or decline a request → `204` |
| `GET /api/students/me/modules` | my strong modules, then my favorite ones → `[{ code, name, publishedSessions }]` |
| `GET /api/students/me/suggestions` | up to 50 students to befriend, best first (see Suggestions) |
| `GET /api/students/me/friends` | accepted connections → `[{ id, fullName, major, level, rating, ratingCount, verified, avatarUrl }]` |
| `POST /api/students/:id/friend-requests` | send a friend request, or accept theirs if they already asked → `204` |

## Suggestions

`/students/*` is for approved students only (admins → `403 STUDENTS_ONLY`).

`GET /students/me/suggestions` → `[{ id, fullName, major, level, rating, ratingCount, verified, avatarUrl, modules: [code], friendStatus }]`.
"Modules" are a student's strong modules (profile) and favorite modules (settings). Suggested: approved, active
students with a profile, except me, anyone I already have a connection row with (friends, pending either way, or
declined), anyone whose `profile_visibility` isn't `everyone`, and anyone whose `friend_requests` setting would refuse
my request (`nobody`, or `sameMajor` with another department). Score, same as `rankSuggestions()` in the frontend:
10 per shared module, +4 same department, +2 same level, + rating / 5.

`POST /students/:id/friend-requests` (`id` = the student's public id) calls `send_connection_request()`: it notifies them,
or accepts their pending request to me. Errors: `404 STUDENT_NOT_FOUND`, `400 CANNOT_CONNECT_TO_SELF`,
`403 FRIEND_REQUESTS_NOT_ALLOWED`, `409 CONNECTION_ALREADY_EXISTS`, `429 RATE_LIMITED` (30 per 15 minutes).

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
`active` while it runs and `completed` once it has ended. Participants are in `session_members`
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

## Not done yet

Password and email change, password reset, device list, verification resubmission,
admin registration review, re-encoding uploaded images (to strip EXIF/GPS data).
Before deploying behind a proxy, set Express `trust proxy` so rate limits see real client IPs.
