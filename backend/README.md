# Tanawar API

Node 22 + Express + PostgreSQL. So far: **authentication** and **Study With Me** (student side).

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
psql -h localhost -U tanawar_owner -d tanawar_test -f seed.sql
~~~

**Not done yet** (next phases): the admin side (`docs/study-with-me-admin.md`: overview, rooms, analytics, reports,
close / reopen, remove / warn, notes, audit events), the privacy option `learning.studyWithMe.showInRanking`,
notifications, the on/off platform setting, avatar URLs (always `null` for now), and a push channel (SSE or WebSocket)
to replace polling.
