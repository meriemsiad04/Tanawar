# Tanawar database (PostgreSQL 16+)

```
backend/db/
├── migrations/
│   ├── 000_setup.sql      roles, schema, extensions, default privileges (superuser, once)
│   ├── 001_schema.sql     21 tables, constraints, indexes            (tanawar_owner)
│   └── 002_functions.sql  triggers + atomic functions                  (tanawar_owner)
├── seed.sql               development data                             (tanawar_owner)
└── tests/concurrency_test.sh   parallel-requests test                  (tanawar_app)
```

## Install

```bash
createdb -U postgres tanawar
psql -U postgres -d tanawar -v owner_password='CHANGE_ME' -v app_password='CHANGE_ME' -f migrations/000_setup.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f migrations/001_schema.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f migrations/002_functions.sql
psql "postgres://tanawar_owner:CHANGE_ME@localhost/tanawar" -f seed.sql        # dev only
```

The API's `.env` uses the **app** role, never the owner or `postgres`:

```
DATABASE_URL=postgres://tanawar_app:CHANGE_ME@localhost:5432/tanawar
```

## Tables

```mermaid
erDiagram
  users ||--|| user_profiles : has
  users ||--|| user_settings : has
  users ||--o{ user_modules : studies
  users ||--o{ auth_tokens : ""
  users ||--o{ refresh_tokens : ""
  faculties ||--o{ departments : has
  departments ||--o{ user_profiles : ""
  modules ||--o{ module_translations : "name per locale"
  modules ||--o{ user_modules : ""
  users ||--o{ study_sessions : hosts
  modules ||--o{ study_sessions : ""
  study_sessions ||--o{ session_members : ""
  study_sessions ||--o{ join_requests : ""
  study_sessions ||--o{ session_messages : "classroom chat"
  users ||--o{ resources : uploads
  modules ||--o{ resources : ""
  users ||--o{ connections : ""
  users ||--o{ notifications : receives
  users ||--o{ reports : files
  users ||--o{ user_sanctions : ""
```

| Frontend page | Tables |
|---|---|
| Register / Login / VerifyEmail / Forget / Reset | `users`, `auth_tokens`, `refresh_tokens` |
| Profile / Settings | `user_profiles`, `user_settings`, `user_modules`, `departments`, `faculties` |
| Explore / Create / Edit / Details / MySessions | `study_sessions`, `session_members` |
| JoinReq | `join_requests` |
| Classroom | `session_messages`, `session_members`, `resources.session_id` |
| Resources / ResourcesModeration | `resources` |
| Connections | `connections` |
| Notifications | `notifications` |
| Admin: Modules / Reports / Users / Settings | `modules`, `module_translations`, `reports`, `user_sanctions`, `platform_settings`, `faculties`, `departments` |

**University structure:** the platform serves one university (UMBB), so there is no universities table. UMBB has faculties (INGM, INIM, INH, Boudouaou, INELEC), each faculty has departments, and a student's profile points to their department. Their faculty is found through the department, so it is not stored twice. Admins add and rename faculties and departments. To retire one, set `is_active = false`: deleting a faculty that has departments, or a department that has students, is refused.

**Languages:** interface translation is done by i18n in the frontend. The database only stores two language values as `app_locale` (`'en'`, `'fr'`, `'ar'`): `user_settings.preferred_locale` (for e-mails) and `study_sessions.language` (the language a session is given in).

## Primary key strategy

| Kind of table | Primary key | Why |
|---|---|---|
| Entities (users, sessions, resources …) | `id bigint generated always as identity` | 8 bytes, sequential (fast inserts and joins), cannot be written by mistake |
| Link tables (user_modules, session_members …) | composite `(a_id, b_id)` | the pair *is* the identity and duplicates are impossible |
| 1:1 extensions (user_profiles, user_settings) | `user_id` (also the FK) | exactly one row per user |
| Single-row config (platform_settings) | `id boolean` that must be `true` | a second row is impossible |

`users`, `study_sessions` and `resources` also have `public_id uuid`. **Put `public_id` in URLs and JSON responses, never `id`**, so nobody can enumerate `/users/1`, `/users/2`, …

## Normalisation (3NF)

- Each fact is stored once: no `member_count`, no `unread_count`, no copied host names. Compute them with queries.
- Translations get their own table (`module_translations`) instead of `name_en/name_fr/name_ar` columns.
- Notifications store references (type + ids) instead of text, so the frontend shows them in the reader's language.
- Reports keep one target column per kind and a CHECK makes exactly one of them set. The target type is not stored a second time.
- `users.status` is the current state, and `user_sanctions` is the history of why it changed (an audit log).

## Concurrency and ACID

| Race condition | Protection |
|---|---|
| 20 students accepted into a 3-seat session at the same moment | `session_members` trigger locks the session row (`FOR NO KEY UPDATE`) then counts. Joins on the same session queue up; other sessions are not blocked. |
| Double click on "Join" | partial unique index `join_requests_one_pending_uk` |
| Host creates two sessions at overlapping times | exclusion constraint `study_sessions_host_no_overlap_ex` |
| Two admins approve/reject the same session | conditional update `… where status = 'pending'`: only one matches |
| A and B click "Connect" on each other | unique index on `(least, greatest)` of the pair; the second request auto-accepts |
| Password reset link opened twice | single `update … where used_at is null … returning` |
| Two tabs edit the same session | `version` column (optimistic locking, see below) |
| A step fails halfway (accept: request + member + notification) | each function is one transaction: all or nothing |

`tests/concurrency_test.sh` checks all of these with parallel connections.

Rules for your Node code:

1. Keep the default isolation level, **READ COMMITTED**. The capacity trigger refuses REPEATABLE READ because it would count members from a stale snapshot.
2. Keep transactions short. Never call an e-mail service, an upload or any external API while a transaction is open. The app role is also capped (`statement_timeout 5s`, `lock_timeout 3s`, `idle_in_transaction_session_timeout 10s`).
3. When you lock several things, lock the **session row first**, then requests and members. The functions in `002_functions.sql` already follow this order.

## Protection

- **SQL injection:** always use parameters (`$1`, `$2`) with `pg`. Never build SQL with template strings. If an injection still slipped through, the `tanawar_app` role cannot DROP, TRUNCATE, ALTER, hard-delete users or delete audit rows.
- **Least privilege:** migrations run as `tanawar_owner`; the API runs as `tanawar_app`.
- **Secrets:** the database only accepts bcrypt/argon2 password hashes (CHECK constraint). E-mail and refresh tokens are stored as SHA-256 hashes, never as raw tokens.
- **Data integrity:** CHECK constraints guard e-mail format, lengths, session times, capacity, file-vs-link rules and status consistency. Triggers enforce the allowed status transitions.

## Using it from Node.js (`npm i pg`)

```js
// src/db/pool.js
import pg from 'pg';
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });

// Parameters, always:
const { rows } = await pool.query(
  'select id, public_id, password_hash, role, status from users where email = $1 and deleted_at is null',
  [email.trim().toLowerCase()],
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
if (r.rowCount === 0) throw new HttpError(409, 'session_was_modified');

// Your own multi-statement transaction:
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}
```

Error mapping for your Express error handler:

```js
const PG_STATUS = {
  TW400: 400, TW403: 403, TW404: 404, TW409: 409,   // raised by 002_functions.sql
  '23505': 409,   // unique violation      (err.constraint = name)
  '23P01': 409,   // exclusion violation   (overlapping sessions)
  '23514': 400,   // check violation
  '23503': 400,   // foreign key violation
  '57014': 503,   // statement timeout
};
// err.message for TW*** codes is a stable key ('session_full', 'already_member' ...)
// to translate with your en/fr/ar locale files.
```

## Scheduled jobs (node-cron)

```js
cron.schedule('*/10 * * * *', () => pool.query('select complete_finished_sessions()'));
cron.schedule('0 3 * * *', () => pool.query(
  "delete from auth_tokens where expires_at < now() - interval '7 days'"));
cron.schedule('0 3 * * *', () => pool.query(
  "delete from refresh_tokens where expires_at < now() - interval '7 days'"));
```
