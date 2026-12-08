# Tanawar database (PostgreSQL 16+)

The database for the backend described in `docs/` and in the header comments of `src/services/*.js`.

```
backend/db/
├── migrations/
│   ├── 000_setup.sql      roles, schema, extensions, default privileges (superuser, once)
│   ├── 001_schema.sql     29 tables, constraints, indexes, UMBB faculties  (tanawar_owner)
│   ├── 002_functions.sql  triggers + atomic functions                       (tanawar_owner)
│   ├── 003_catalog.sql    session rooms, majors, modules, curriculum (+ small demo data), unique names  (tanawar_owner)
│   ├── 004_study_rooms_admin.sql  Study With Me admin: close/reopen, events, notes, reports  (tanawar_owner)
│   ├── 005_operators.sql  operators (role, status, permissions), audit log, super-admin protection  (tanawar_owner)
│   └── 006_announcements_feedback.sql  announcements, feedback + replies, audit categories  (tanawar_owner)
├── seed.sql               development data                                  (tanawar_owner)
└── tests/concurrency_test.sh   14 checks with parallel connections          (tanawar_app)
```

## Install

```bash
createdb -U postgres tanawar
psql -U postgres -d tanawar -v owner_password='CHANGE_ME' -v app_password='CHANGE_ME' -f migrations/000_setup.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f migrations/001_schema.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f migrations/002_functions.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f migrations/003_catalog.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f migrations/004_study_rooms_admin.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f migrations/005_operators.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f migrations/006_announcements_feedback.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f seed.sql        # dev only
```

Already have the database from `setup-local.sh`? Apply the catalog migration (safe to re-run) with `bash db/apply-migrations.sh` (run from `backend/`).

The API's `.env` uses the **app** role, never the owner or `postgres`:

```
DATABASE_URL=postgres://tanawar_app:CHANGE_ME@localhost:5432/tanawar
```

Dev accounts from `seed.sql` (same as the frontend demo, sign in with the matricule):

| Matricule | Password | Who |
|---|---|---|
| `100000000001` | `admin1234` | admin |
| `202131012345` | `demo1234` | Sara, approved, L3 Informatique |
| `202131012346` / `…47` | `demo1234` | Yacine, Lina, approved |
| `202131012348` | `demo1234` | Omar, **pending** (in the admin review queue) |

The seed's departments, locations and modules are the frontend's placeholder lists (`src/data/*`). Replace them with UMBB's real ones from the admin panel.

## Tables

| Frontend | Tables |
|---|---|
| Sign up / sign in / Google (`docs/registration-verification.md`) | `users`, `verification_submissions`, `document_access_log`, `auth_tokens`, `refresh_tokens` |
| Profile setup / profile (`profileService.js`) | `user_profiles`, `user_strong_modules` |
| Settings (`docs/settings.md`) | `user_settings`, `user_favorite_modules`, `user_learning_goals`, `user_study_times`; devices = `refresh_tokens` |
| Sessions, join requests, classroom (`sessionsService.js`) | `study_sessions`, `session_members`, `join_requests`, `session_messages`, `resources` |
| Connections, ratings (`studentsService.js`) | `connections`, `student_ratings` |
| Study With Me (`docs/study-with-me.md`) | `study_rooms`, `study_sittings`, view `study_sittings_effective` |
| Notifications | `notifications` |
| Admin | `faculties`, `departments`, `locations`, `modules`, `module_levels`, `reports`, `user_sanctions`, `platform_settings` |

```mermaid
erDiagram
  faculties ||--o{ departments : has
  departments ||--o{ user_profiles : "major"
  users ||--|| user_profiles : has
  users ||--|| user_settings : has
  users ||--o{ verification_submissions : "attempts"
  verification_submissions ||--o{ document_access_log : "who opened it"
  users ||--o{ refresh_tokens : "devices"
  modules ||--o{ module_levels : "taught at"
  users ||--o{ study_sessions : hosts
  modules ||--o{ study_sessions : ""
  locations ||--o{ study_sessions : "onsite"
  study_sessions ||--o{ session_members : ""
  study_sessions ||--o{ join_requests : "private"
  study_sessions ||--o{ resources : "attached"
  users ||--o{ connections : friends
  users ||--o{ student_ratings : rates
  study_rooms ||--o{ study_sittings : ""
  users ||--o{ study_sittings : studies
  users ||--o{ notifications : receives
```

**University structure.** One university (UMBB), so there is no universities table: faculties (INGM, INIM, INH, Boudouaou, INELEC, inserted by the migration) → departments. A student's **major is their department**; their faculty is found through it. Admins add and rename faculties, departments, locations and modules. To retire one, set `is_active = false`: deleting one that is in use is refused.

**Languages.** The UI is translated by i18n. The database stores only `user_settings.language` (`en`/`fr`/`ar`).

## Primary key strategy

| Kind of table | Primary key | Why |
|---|---|---|
| Entities (users, sessions, rooms …) | `id bigint generated always as identity` | 8 bytes, sequential (fast inserts and joins), cannot be written by mistake |
| Link tables (session_members, module_levels …) | composite `(a_id, b_id)` | the pair *is* the identity; duplicates are impossible |
| 1:1 extensions (user_profiles, user_settings) | `user_id` (also the FK) | exactly one row per user |
| Capped lists (strong modules ≤ 8, favourites ≤ 10, goals ≤ 3) | `(user_id, position)` + `CHECK (position ≤ N)` | the limit is part of the key, so it holds even under concurrent saves, without any lock |
| Single-row config (platform_settings) | `id boolean` that must be `true` | a second row is impossible |

`users`, `study_sessions`, `resources` and `study_rooms` also have `public_id uuid`. **Put `public_id` in URLs and JSON, never `id`**, so nobody can enumerate `/students/1`, `/students/2`, …

## Normalisation (3NF)

- Each fact is stored once. Seats booked, rating average/count, study time, `profileCompleted` (= a profile row exists) and session "live" (= approved and now between start and end) are computed, never stored.
- The resource kind shown in the UI (`pdf`, `video`, `image`, `link`) is derived from `kind` + `mime_type`.
- Notifications store references (type + ids), not text, so each student reads them in their own language.
- `users.verification_status` and `users.status` are the *current* state; `verification_submissions` and `user_sanctions` are the history of why it changed.
- A verification submission keeps the name and matricule *as submitted in that attempt*: that's audit history, not a copy.

## Concurrency and ACID

| Race condition | Protection |
|---|---|
| Two sign-ups with the same matricule / e-mail / Google account | unique indexes → `MATRICULE_TAKEN`, `EMAIL_TAKEN`, `GOOGLE_ACCOUNT_EXISTS` |
| Two admins review the same registration or session | `UPDATE … WHERE status = 'pending'` → the second gets `ALREADY_REVIEWED` |
| 20 students take the last 3 seats | `session_members` trigger locks the session row (`FOR NO KEY UPDATE`), counts, then inserts → `SESSION_FULL` |
| Double click on "Request to join" | partial unique index (one pending request per student and session) |
| Host creates two sessions at overlapping times | exclusion constraint on `(host_id, time range)` |
| Same student joins study rooms from several tabs | the student's row is locked, plus a unique index on open sittings → one open sitting, always |
| Student creates 10 rooms at once (limit 3 / 24 h) | the student's row is locked, then the rooms are counted → `ROOM_LIMIT` |
| A and B click "Add friend" on each other | unique index on the pair; the second request auto-accepts |
| Reset / confirmation link opened twice | one conditional `UPDATE … WHERE used_at IS NULL` |
| Two tabs edit the same session or profile | `version` column (optimistic locking) |
| A step fails halfway (register = user + settings + submission) | each function is one transaction: all or nothing |

`tests/concurrency_test.sh` checks all of these with parallel connections.

Rules for the Node code:

1. Keep the default isolation level, **READ COMMITTED**. The seats trigger refuses REPEATABLE READ because it would count from a stale snapshot.
2. Keep transactions short. Never call e-mail, file storage or Google inside a transaction. The app role is capped anyway (`statement_timeout 5s`, `lock_timeout 3s`, `idle_in_transaction_session_timeout 10s`).
3. Lock order is **users row → session row → child rows**. The functions already follow it.

## Study With Me timing

Implements the rules of `docs/study-with-me.md`:

- All times come from the database clock. Inserts force `joined_at`/`last_heartbeat_at` to `now()`. A trigger refuses any other heartbeat time, any change to `joined_at`, and any change to a closed sitting.
- **Always read sittings through the view `study_sittings_effective`.** It already treats a sitting with no heartbeat for 90 s as ended at its last heartbeat (`is_open`, effective `left_at`), so nobody is shown as studying after they left, even before the sweep runs.
- `heartbeat_study_room()` only accepts a sitting whose last heartbeat is less than 90 s old. A late heartbeat gets `NOT_IN_ROOM` and never revives it.
- `study_daily_seconds(user, from, to)` returns seconds per calendar day in `Africa/Algiers`, splitting sittings that cross midnight. `todaySeconds`, `weekSeconds`, `last7`, `bestDaySeconds` and `streakDays` come from it.
- The setting `learning.studyWithMe.showInRanking` (`user_settings.swm_show_in_ranking`) must be applied in the participant-list query.

## Settings enforced by the database

- **Notifications**: a trigger silently drops notifications the recipient turned off (sessions, reminders, friend requests, resources, achievements). Account and verification notifications always go through.
- **Friend requests**: `send_connection_request()` refuses when the addressee chose `nobody`, or `sameMajor` and the departments differ (`FRIEND_REQUESTS_NOT_ALLOWED`).
- The `profile_visibility`, `activity_visibility` and `stats_visibility` audiences must be applied in the queries that show *another* student's data (`friends` = accepted connections).

## Protection

- **SQL injection**: always use parameters (`$1`, `$2`) with `pg`, never template strings. Even if an injection slipped through, `tanawar_app` cannot DROP, TRUNCATE, ALTER, hard-delete users, rewrite submitted documents or audit logs, or change study times.
- **Least privilege**: migrations run as `tanawar_owner`, the API runs as `tanawar_app`.
- **Secrets**: only bcrypt/argon2 password hashes are accepted. E-mail and refresh tokens are stored as SHA-256 hashes. ID documents: only the private storage key, MIME (JPEG/PNG/WEBP/PDF), size ≤ 5 MB and SHA-256 are stored, and every admin access is logged through `log_document_access()`.
- **Defence in depth**: hosting, joining, attaching, rating and studying check in the database that the account is active and approved (`VERIFICATION_PENDING`, `VERIFICATION_REJECTED`, `ACCOUNT_SUSPENDED`), in addition to the API middleware.
- **Account deletion**: `delete_account()` cancels hosted sessions (participants are notified), signs out every device, erases profile, settings and verification records, and anonymises the user row. It returns the storage keys of the files the API must delete. The matricule and e-mail become free again.

## Functions the API calls

| Endpoint | SQL |
|---|---|
| `POST /auth/register` | `register_user(method, email, password_hash, google_sub, full_name, matricule, document_type, storage_key, original_name, mime_type, size_bytes, sha256)` → user id |
| `POST /students/me/verification` | `resubmit_verification(user_id, full_name, matricule, document_type, storage_key, original_name, mime_type, size_bytes, sha256)` |
| `POST /admin/registrations/:id/approve` · `/reject` | `review_registration(submission_id, admin_id, approve, reason)` |
| `GET /admin/registrations/:id/document` | `log_document_access(submission_id, admin_id)` → storage key |
| E-mail links | `verify_email(token_hash)`, `reset_password(token_hash, new_hash)`, `confirm_email_change(token_hash)` |
| `POST /sessions/:id/join` · `/leave` | `join_session(session_id, user_id)`, `leave_session(session_id, user_id)` |
| `POST` · `DELETE /sessions/:id/join-requests` | `request_to_join(session_id, user_id, message)`, `cancel_join_request(session_id, user_id)` |
| `POST /join-requests/:id/approve` · `/decline` | `accept_join_request(request_id, host_id)`, `reject_join_request(request_id, host_id)` |
| Cancel a session / admin review | `cancel_session(session_id, host_id)`, `review_session(session_id, admin_id, approve, reason)` |
| `POST /students/:id/friend-requests` | `send_connection_request(from_id, to_id)`, `respond_connection_request(id, user_id, accept)` |
| `PUT /students/:id/rating` | `rate_student(rater_id, rated_id, value, comment)` → `{ rating, rating_count }` |
| `POST /study-rooms/:id/join` · `/leave` · `/heartbeat` | `join_study_room(room_id, user_id)`, `leave_study_room(room_id, user_id)`, `heartbeat_study_room(room_id, user_id)` |
| `GET /study-rooms/me/stats` | `study_daily_seconds(user_id, from, to)` |
| `POST /students/me/deactivate` · `DELETE /students/me` | `deactivate_account(user_id)`, `delete_account(user_id)` → storage keys to delete |

Creating sessions, rooms, resources and saving profile/settings are plain `INSERT`/`UPDATE`s: the triggers enforce the rules. An instant session starts at the database's `now()` and is approved immediately. A scheduled one must start in the future, and it needs admin approval only if `platform_settings.require_session_approval` is on (off by default).

## Using it from Node.js (`npm i pg`)

```js
// src/db/pool.js
import pg from 'pg';
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });

// Parameters, always:
const { rows } = await pool.query(
  `select id, public_id, password_hash, role, status, verification_status
     from users where matricule = $1 and deleted_at is null`,
  [matricule],
);

// Multi-step operations: call the function, it is already one transaction.
await pool.query('select accept_join_request($1, $2)', [requestId, req.user.id]);

// Optimistic locking on edit forms: the client sends back the version it loaded.
const r = await pool.query(
  `update study_sessions set title = $1, description = $2
    where public_id = $3 and host_id = $4 and version = $5
   returning public_id, version`,
  [title, description, publicId, req.user.id, version],
);
if (r.rowCount === 0) throw new HttpError(409, 'SESSION_WAS_MODIFIED');
```

Error handling: database errors already carry the frontend's error codes.

```js
const STATUS = { TW400: 400, TW403: 403, TW404: 404, TW409: 409, TW429: 429,
                 '23505': 409, '23P01': 409, '23514': 422, '23503': 422, '57014': 503 };

app.use((err, req, res, next) => {
  const status = STATUS[err.code];
  if (!status) return next(err);
  // TW*** errors: err.message is the code ('MATRICULE_TAKEN', 'SESSION_FULL', 'NOT_IN_ROOM' ...)
  // constraint errors: err.constraint names the rule that failed
  const code = err.code.startsWith('TW') ? err.message : (err.constraint ?? 'VALIDATION_ERROR');
  res.status(status).json({ code, message: code });
});
```

## Scheduled jobs (node-cron or pg_cron)

```js
cron.schedule('*/30 * * * * *', () => pool.query('select expire_stale_sittings()'));     // every 30 s
cron.schedule('*/5 * * * *',    () => pool.query('select complete_finished_sessions()'));
cron.schedule('0 * * * *',      () => pool.query('select archive_idle_study_rooms()'));
cron.schedule('0 3 * * *',      () => pool.query(
  "delete from auth_tokens where expires_at < now() - interval '7 days'"));
cron.schedule('0 3 * * *',      () => pool.query(
  "delete from refresh_tokens where expires_at < now() - interval '30 days'"));
```
