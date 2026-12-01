-- =============================================================================
-- 001_schema.sql — tables, constraints and indexes. Run as tanawar_owner.
--
-- Rules followed everywhere:
--  * Every table has a primary key:
--      - entity tables   -> id bigint generated always as identity
--      - link tables     -> composite key of the two foreign keys
--      - 1:1 extensions  -> the parent's id (user_profiles.user_id ...)
--      - single-row config -> boolean key that must be true (platform_settings)
--  * Tables whose rows appear in URLs also get public_id uuid. The API exposes
--    public_id, never id, so nobody can guess /users/1, /users/2 ...
--  * 3NF: each fact is stored once. Counts (members, unread notifications ...)
--    are computed with queries, not stored in columns that could drift.
--  * Every foreign key column is indexed.
--  * The database refuses bad data itself (CHECK, UNIQUE, EXCLUDE, NOT NULL),
--    so a bug in the API cannot write an impossible state.
-- =============================================================================

begin;

set local search_path = tanawar, public;

-- -----------------------------------------------------------------------------
-- Enumerated types
-- -----------------------------------------------------------------------------
create type user_role           as enum ('student', 'admin');
create type user_status         as enum ('active', 'suspended', 'banned');
create type app_locale          as enum ('en', 'fr', 'ar');
create type study_level         as enum ('L1', 'L2', 'L3', 'M1', 'M2', 'PhD', 'other');
create type token_purpose       as enum ('email_verification', 'password_reset');
create type session_mode        as enum ('online', 'in_person');
create type session_status      as enum ('pending', 'approved', 'rejected', 'cancelled', 'completed');
create type join_request_status as enum ('pending', 'accepted', 'rejected', 'cancelled');
create type resource_kind       as enum ('file', 'link');
create type review_status       as enum ('pending', 'approved', 'rejected');
create type connection_status   as enum ('pending', 'accepted', 'declined');
create type report_reason       as enum ('spam', 'harassment', 'inappropriate_content', 'cheating', 'other');
create type report_status       as enum ('open', 'resolved', 'dismissed');
create type sanction_type       as enum ('warning', 'suspension', 'ban', 'lift');
create type notification_type   as enum (
  'join_request_received', 'join_request_accepted', 'join_request_rejected',
  'session_approved', 'session_rejected', 'session_cancelled', 'session_reminder',
  'connection_request_received', 'connection_request_accepted',
  'resource_approved', 'resource_rejected',
  'account_warning'
);

-- -----------------------------------------------------------------------------
-- Reference data
-- -----------------------------------------------------------------------------
-- The platform is for one university (UMBB), so there is no universities
-- table: UMBB -> faculties -> departments. Admins add/rename them from the
-- admin panel. To retire one, set is_active = false: deleting a faculty
-- that still has departments, or a department that students belong to, is
-- refused (ON DELETE RESTRICT) so no student loses their department.
create table faculties (
  id         bigint generated always as identity primary key,
  code       text not null,
  name       text not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint faculties_code_uk unique (code),
  constraint faculties_name_uk unique (name),
  constraint faculties_code_ck check (code ~ '^[A-Z0-9_-]{2,20}$'),
  constraint faculties_name_ck check (length(btrim(name)) between 2 and 200)
);

create table departments (
  id         bigint generated always as identity primary key,
  faculty_id bigint not null references faculties (id) on delete restrict,
  name       text not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Same department name allowed in two faculties, not twice in one.
  -- This unique index starts with faculty_id, so it also indexes the FK.
  constraint departments_faculty_name_uk unique (faculty_id, name),
  constraint departments_name_ck check (length(btrim(name)) between 2 and 200)
);

-- UMBB faculties (real data, needed in production too). Admins can rename
-- them to their full names from the admin panel.
insert into faculties (code, name) values
  ('INGM',      'INGM'),
  ('INIM',      'INIM'),
  ('INH',       'INH'),
  ('BOUDOUAOU', 'Boudouaou'),
  ('INELEC',    'INELEC');

-- -----------------------------------------------------------------------------
-- Users and authentication
-- -----------------------------------------------------------------------------
create table users (
  id                bigint generated always as identity primary key,
  public_id         uuid not null default gen_random_uuid(),
  email             text not null,
  password_hash     text not null,
  role              user_role not null default 'student',
  status            user_status not null default 'active',
  email_verified_at timestamptz,
  last_login_at     timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  constraint users_public_id_uk unique (public_id),
  -- The API must lowercase/trim e-mails; the DB refuses it otherwise, so
  -- "Ali@x.com" and "ali@x.com" can never become two accounts.
  constraint users_email_normalized_ck check (email = lower(btrim(email))),
  constraint users_email_format_ck     check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  -- Only bcrypt / argon2 hashes are accepted: a plain-text password is refused.
  constraint users_password_hash_ck    check (password_hash ~ '^\$(2[aby]|argon2(id|i|d))\$')
);
-- One live account per e-mail (a deleted account frees its e-mail).
create unique index users_email_uk on users (email) where deleted_at is null;

create table user_profiles (           -- 1:1 with users, so the PK is the FK
  user_id       bigint primary key references users (id) on delete cascade,
  first_name    text not null,
  last_name     text not null,
  bio           text,
  avatar_path   text,
  department_id bigint references departments (id) on delete restrict,  -- faculty = department's faculty
  study_level   study_level,
  version       integer not null default 1,   -- optimistic locking, see 002
  updated_at    timestamptz not null default now(),
  constraint user_profiles_first_name_ck check (length(btrim(first_name)) between 1 and 80),
  constraint user_profiles_last_name_ck  check (length(btrim(last_name)) between 1 and 80),
  constraint user_profiles_bio_ck        check (bio is null or length(bio) <= 1000)
);
create index user_profiles_department_id_idx on user_profiles (department_id);

create table user_settings (           -- 1:1 with users
  user_id             bigint primary key references users (id) on delete cascade,
  preferred_locale    app_locale not null default 'fr',
  email_notifications boolean not null default true,
  session_reminders   boolean not null default true,
  updated_at          timestamptz not null default now()
);

-- E-mail verification and password-reset links. Only a SHA-256 hash of the
-- token is stored: a leaked database dump cannot be used to reset passwords.
create table auth_tokens (
  id         bigint generated always as identity primary key,
  user_id    bigint not null references users (id) on delete cascade,
  purpose    token_purpose not null,
  token_hash text not null,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now(),
  constraint auth_tokens_token_hash_uk unique (token_hash),
  constraint auth_tokens_expiry_ck check (expires_at > created_at)
);
create index auth_tokens_user_id_idx on auth_tokens (user_id, purpose) where used_at is null;

-- Refresh tokens (one row per logged-in device). Rotation: when a token is
-- used it is revoked and replaced; reuse of a revoked token in the same
-- family means it was stolen -> revoke the whole family.
create table refresh_tokens (
  id          bigint generated always as identity primary key,
  user_id     bigint not null references users (id) on delete cascade,
  family_id   uuid   not null,
  token_hash  text   not null,
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  user_agent  text,
  ip_address  inet,
  created_at  timestamptz not null default now(),
  constraint refresh_tokens_token_hash_uk unique (token_hash),
  constraint refresh_tokens_expiry_ck check (expires_at > created_at)
);
create index refresh_tokens_user_id_idx   on refresh_tokens (user_id) where revoked_at is null;
create index refresh_tokens_family_id_idx on refresh_tokens (family_id);

-- -----------------------------------------------------------------------------
-- Modules (subjects). Names are translated, so they live in their own table:
-- one row per (module, locale) instead of name_en / name_fr / name_ar columns.
-- -----------------------------------------------------------------------------
create table modules (
  id         bigint generated always as identity primary key,
  code       text not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint modules_code_uk unique (code),
  constraint modules_code_ck check (code ~ '^[A-Z0-9_-]{2,20}$')
);

create table module_translations (
  module_id   bigint not null references modules (id) on delete cascade,
  locale      app_locale not null,
  name        text not null,
  description text,
  primary key (module_id, locale),
  constraint module_translations_name_ck check (length(btrim(name)) between 2 and 120)
);

create table user_modules (            -- modules a student studies (M:N)
  user_id   bigint not null references users (id) on delete cascade,
  module_id bigint not null references modules (id) on delete cascade,
  primary key (user_id, module_id)
);
create index user_modules_module_id_idx on user_modules (module_id);

-- -----------------------------------------------------------------------------
-- Study sessions
-- -----------------------------------------------------------------------------
create table study_sessions (
  id               bigint generated always as identity primary key,
  public_id        uuid not null default gen_random_uuid(),
  host_id          bigint not null references users (id) on delete cascade,
  module_id        bigint not null references modules (id),
  language         app_locale not null,       -- language the session is given in
  title            text not null,
  description      text,
  mode             session_mode not null,
  meeting_url      text,
  location         text,
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  capacity         integer not null,          -- participants, host not counted
  status           session_status not null default 'pending',
  reviewed_by      bigint references users (id) on delete set null,
  reviewed_at      timestamptz,
  rejection_reason text,
  cancelled_at     timestamptz,
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- Derived by the database itself, never written by the API: full-text search
  -- for the Explore page. 'simple' config because content is in ar/fr/en.
  search_vector    tsvector generated always as (
                     to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(description, ''))
                   ) stored,
  constraint study_sessions_public_id_uk unique (public_id),
  constraint study_sessions_title_ck     check (length(btrim(title)) between 3 and 150),
  constraint study_sessions_desc_ck      check (description is null or length(description) <= 3000),
  constraint study_sessions_time_ck      check (ends_at > starts_at and ends_at <= starts_at + interval '8 hours'),
  constraint study_sessions_capacity_ck  check (capacity between 1 and 200),
  constraint study_sessions_place_ck     check (
    (mode = 'online'    and location is null) or
    (mode = 'in_person' and location is not null and meeting_url is null)
  ),
  constraint study_sessions_rejected_ck  check (status <> 'rejected'  or rejection_reason is not null),
  constraint study_sessions_cancelled_ck check ((status = 'cancelled') = (cancelled_at is not null)),
  -- A host cannot have two live sessions at overlapping times. Enforced by
  -- the database, so two simultaneous "create session" requests cannot both pass.
  constraint study_sessions_host_no_overlap_ex exclude using gist (
    host_id with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status in ('pending', 'approved'))
);
create index study_sessions_host_id_idx       on study_sessions (host_id);
create index study_sessions_module_id_idx     on study_sessions (module_id);
create index study_sessions_reviewed_by_idx   on study_sessions (reviewed_by) where reviewed_by is not null;
create index study_sessions_explore_idx       on study_sessions (starts_at, id) where status = 'approved';
create index study_sessions_pending_idx       on study_sessions (created_at, id) where status = 'pending';
create index study_sessions_search_idx        on study_sessions using gin (search_vector);

-- Current members of a session. Capacity is enforced by a trigger (002).
create table session_members (
  session_id bigint not null references study_sessions (id) on delete cascade,
  user_id    bigint not null references users (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index session_members_user_id_idx on session_members (user_id);

-- History of join requests (who asked, what the host decided).
create table join_requests (
  id         bigint generated always as identity primary key,
  session_id bigint not null references study_sessions (id) on delete cascade,
  user_id    bigint not null references users (id) on delete cascade,
  message    text,
  status     join_request_status not null default 'pending',
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint join_requests_message_ck check (message is null or length(message) <= 500),
  constraint join_requests_decided_ck check ((status = 'pending') = (decided_at is null))
);
-- At most ONE pending request per student per session, even if they
-- double-click "Join" and two requests arrive at the same millisecond.
create unique index join_requests_one_pending_uk on join_requests (session_id, user_id) where status = 'pending';
create index join_requests_session_pending_idx on join_requests (session_id, created_at) where status = 'pending';
create index join_requests_user_id_idx         on join_requests (user_id);

-- Classroom chat.
create table session_messages (
  id         bigint generated always as identity primary key,
  session_id bigint not null references study_sessions (id) on delete cascade,
  sender_id  bigint not null references users (id) on delete cascade,
  body       text not null,
  created_at timestamptz not null default now(),
  edited_at  timestamptz,
  deleted_at timestamptz,
  constraint session_messages_body_ck check (length(btrim(body)) between 1 and 4000)
);
-- (session_id, id) supports "load older messages" with keyset pagination.
create index session_messages_session_idx   on session_messages (session_id, id);
create index session_messages_sender_id_idx on session_messages (sender_id);

-- -----------------------------------------------------------------------------
-- Resources
-- -----------------------------------------------------------------------------
create table resources (
  id               bigint generated always as identity primary key,
  public_id        uuid not null default gen_random_uuid(),
  uploader_id      bigint not null references users (id) on delete cascade,
  module_id        bigint not null references modules (id),
  session_id       bigint references study_sessions (id) on delete cascade, -- set when shared in a classroom
  kind             resource_kind not null,
  title            text not null,
  description      text,
  storage_key      text,      -- file: path/key in local disk, S3 or Cloudinary
  mime_type        text,
  size_bytes       bigint,
  url              text,      -- link
  status           review_status not null default 'pending',
  reviewed_by      bigint references users (id) on delete set null,
  reviewed_at      timestamptz,
  rejection_reason text,
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint resources_public_id_uk   unique (public_id),
  constraint resources_storage_key_uk unique (storage_key),
  constraint resources_title_ck       check (length(btrim(title)) between 3 and 150),
  constraint resources_kind_ck        check (
    (kind = 'file' and storage_key is not null and mime_type is not null and size_bytes > 0 and url is null) or
    (kind = 'link' and url ~ '^https?://' and storage_key is null and mime_type is null and size_bytes is null)
  ),
  constraint resources_rejected_ck    check (status <> 'rejected' or rejection_reason is not null)
);
create index resources_uploader_id_idx    on resources (uploader_id);
create index resources_module_approved_idx on resources (module_id, created_at desc) where status = 'approved';
create index resources_module_id_idx      on resources (module_id);
create index resources_session_id_idx     on resources (session_id) where session_id is not null;
create index resources_reviewed_by_idx    on resources (reviewed_by) where reviewed_by is not null;
create index resources_pending_idx        on resources (created_at, id) where status = 'pending';

-- -----------------------------------------------------------------------------
-- Connections between students
-- -----------------------------------------------------------------------------
create table connections (
  id           bigint generated always as identity primary key,
  requester_id bigint not null references users (id) on delete cascade,
  addressee_id bigint not null references users (id) on delete cascade,
  status       connection_status not null default 'pending',
  responded_at timestamptz,
  created_at   timestamptz not null default now(),
  constraint connections_not_self_ck check (requester_id <> addressee_id),
  constraint connections_responded_ck check ((status = 'pending') = (responded_at is null))
);
-- One row per PAIR whatever the direction: if A->B exists, B->A is refused,
-- even when both click "Connect" at the same time.
create unique index connections_pair_uk on connections (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index connections_requester_id_idx on connections (requester_id);
create index connections_addressee_id_idx on connections (addressee_id);

-- -----------------------------------------------------------------------------
-- Notifications. They reference rows instead of copying text, so the
-- frontend renders them in the reader's language and they never go stale.
-- -----------------------------------------------------------------------------
create table notifications (
  id              bigint generated always as identity primary key,
  recipient_id    bigint not null references users (id) on delete cascade,
  type            notification_type not null,
  actor_id        bigint references users (id) on delete set null,
  session_id      bigint references study_sessions (id) on delete cascade,
  join_request_id bigint references join_requests (id) on delete cascade,
  connection_id   bigint references connections (id) on delete cascade,
  resource_id     bigint references resources (id) on delete cascade,
  read_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index notifications_recipient_idx      on notifications (recipient_id, id desc);
create index notifications_unread_idx         on notifications (recipient_id) where read_at is null;
create index notifications_actor_id_idx       on notifications (actor_id)        where actor_id is not null;
create index notifications_session_id_idx     on notifications (session_id)      where session_id is not null;
create index notifications_join_request_idx   on notifications (join_request_id) where join_request_id is not null;
create index notifications_connection_id_idx  on notifications (connection_id)   where connection_id is not null;
create index notifications_resource_id_idx    on notifications (resource_id)     where resource_id is not null;

-- -----------------------------------------------------------------------------
-- Moderation
-- -----------------------------------------------------------------------------
create table reports (
  id               bigint generated always as identity primary key,
  reporter_id      bigint not null references users (id) on delete cascade,
  -- Exactly one target. The target type is deduced from which column is set,
  -- so it is not stored a second time.
  reported_user_id bigint references users (id) on delete cascade,
  session_id       bigint references study_sessions (id) on delete cascade,
  resource_id      bigint references resources (id) on delete cascade,
  message_id       bigint references session_messages (id) on delete cascade,
  reason           report_reason not null,
  details          text,
  status           report_status not null default 'open',
  handled_by       bigint references users (id) on delete set null,
  handled_at       timestamptz,
  resolution_note  text,
  created_at       timestamptz not null default now(),
  constraint reports_one_target_ck check (num_nonnulls(reported_user_id, session_id, resource_id, message_id) = 1),
  constraint reports_not_self_ck   check (reported_user_id is distinct from reporter_id),
  constraint reports_details_ck    check (details is null or length(details) <= 2000),
  constraint reports_handled_ck    check ((status = 'open') = (handled_at is null))
);
-- A user cannot spam the same open report twice.
create unique index reports_open_user_uk     on reports (reporter_id, reported_user_id) where status = 'open' and reported_user_id is not null;
create unique index reports_open_session_uk  on reports (reporter_id, session_id)       where status = 'open' and session_id is not null;
create unique index reports_open_resource_uk on reports (reporter_id, resource_id)      where status = 'open' and resource_id is not null;
create unique index reports_open_message_uk  on reports (reporter_id, message_id)       where status = 'open' and message_id is not null;
create index reports_open_idx             on reports (created_at, id)   where status = 'open';
create index reports_reported_user_id_idx on reports (reported_user_id) where reported_user_id is not null;
create index reports_session_id_idx       on reports (session_id)       where session_id is not null;
create index reports_resource_id_idx      on reports (resource_id)      where resource_id is not null;
create index reports_message_id_idx       on reports (message_id)       where message_id is not null;
create index reports_handled_by_idx       on reports (handled_by)       where handled_by is not null;

-- Audit log of admin actions on users. users.status is the CURRENT state;
-- this table is the history of why it changed.
create table user_sanctions (
  id         bigint generated always as identity primary key,
  user_id    bigint not null references users (id) on delete cascade,
  issued_by  bigint references users (id) on delete set null,
  type       sanction_type not null,
  reason     text not null,
  report_id  bigint references reports (id) on delete set null,
  ends_at    timestamptz,            -- only for suspensions
  created_at timestamptz not null default now(),
  constraint user_sanctions_reason_ck  check (length(btrim(reason)) between 3 and 1000),
  constraint user_sanctions_ends_at_ck check ((type = 'suspension') = (ends_at is not null)),
  constraint user_sanctions_not_self_ck check (issued_by is distinct from user_id)
);
create index user_sanctions_user_id_idx   on user_sanctions (user_id, created_at desc);
create index user_sanctions_issued_by_idx on user_sanctions (issued_by) where issued_by is not null;
create index user_sanctions_report_id_idx on user_sanctions (report_id) where report_id is not null;

-- -----------------------------------------------------------------------------
-- Platform settings: a one-row table. The PK is a boolean that can only be
-- TRUE, so a second row is impossible. Typed columns instead of key/value
-- strings, so every setting is validated.
-- -----------------------------------------------------------------------------
create table platform_settings (
  id                        boolean primary key default true,
  require_session_approval  boolean not null default true,
  require_resource_approval boolean not null default true,
  max_upload_size_mb        integer not null default 20,
  max_session_capacity      integer not null default 50,
  updated_by                bigint references users (id) on delete set null,
  updated_at                timestamptz not null default now(),
  constraint platform_settings_single_row_ck check (id),
  constraint platform_settings_upload_ck     check (max_upload_size_mb between 1 and 500),
  constraint platform_settings_capacity_ck   check (max_session_capacity between 1 and 200)
);
create index platform_settings_updated_by_idx on platform_settings (updated_by);
insert into platform_settings default values;

-- -----------------------------------------------------------------------------
-- Take back privileges the API does not need (granted by default in 000).
-- -----------------------------------------------------------------------------
revoke delete on user_sanctions, reports, platform_settings from tanawar_app;   -- audit trail
revoke insert on platform_settings from tanawar_app;                            -- single row
-- users: the API may only change these columns, and may never hard-delete
-- an account (accounts are soft-deleted with deleted_at).
revoke update, delete on users from tanawar_app;
grant update (email, password_hash, role, status, email_verified_at,
              last_login_at, updated_at, deleted_at) on users to tanawar_app;

commit;
