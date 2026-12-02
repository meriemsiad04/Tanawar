-- =============================================================================
-- 001_schema.sql — tables, constraints and indexes. Run as tanawar_owner.
-- Matches the frontend contracts in docs/ and src/services/*.js.
--
-- Rules followed everywhere:
--  * Every table has a primary key:
--      - entity tables        -> id bigint generated always as identity
--      - link tables          -> composite key of the two foreign keys
--      - 1:1 extensions       -> the parent's id (user_profiles.user_id ...)
--      - capped ordered lists -> (user_id, position) with CHECK position <= N:
--                                the limit ("max 8 strong modules") is part
--                                of the key, so it is race-proof with no lock
--      - single-row config    -> boolean key that must be true (platform_settings)
--  * Tables whose rows appear in URLs also get public_id uuid. The API exposes
--    public_id, never id, so nobody can guess /students/1, /students/2 ...
--  * 3NF: each fact is stored once. Counts (seats booked, ratings, study time)
--    and derived flags (profileCompleted, "live") are computed, never stored.
--  * Every foreign key column is indexed.
--  * The database refuses bad data itself (CHECK, UNIQUE, EXCLUDE, NOT NULL),
--    so a bug in the API cannot write an impossible state.
-- =============================================================================

begin;

set local search_path = tanawar, public;

-- -----------------------------------------------------------------------------
-- Enumerated types (values match the strings the frontend uses)
-- -----------------------------------------------------------------------------
create type user_role           as enum ('student', 'admin');
create type user_status         as enum ('active', 'deactivated', 'suspended', 'banned');
create type auth_provider       as enum ('email', 'google');
create type review_status       as enum ('pending', 'approved', 'rejected');
create type document_type       as enum ('student_card', 'enrollment_certificate');
create type study_level         as enum ('L1', 'L2', 'L3', 'M1', 'M2', 'ING1', 'ING2', 'ING3', 'ING4', 'ING5');
create type app_locale          as enum ('en', 'fr', 'ar');
create type theme_mode          as enum ('light', 'dark', 'system');
create type font_size           as enum ('small', 'default', 'large');
create type audience            as enum ('everyone', 'friends', 'private');
create type friend_request_policy as enum ('everyone', 'sameMajor', 'nobody');
create type study_time          as enum ('morning', 'afternoon', 'evening', 'night');
create type token_purpose       as enum ('email_verification', 'password_reset', 'email_change');
create type device_type         as enum ('desktop', 'phone', 'tablet');
create type session_type        as enum ('instant', 'scheduled');
create type session_visibility  as enum ('public', 'private');
create type session_mode        as enum ('online', 'onsite');
create type session_status      as enum ('pending', 'approved', 'rejected', 'cancelled', 'completed');
create type join_request_status as enum ('pending', 'accepted', 'rejected', 'cancelled');
create type resource_kind       as enum ('file', 'link');
create type connection_status   as enum ('pending', 'accepted', 'declined');
create type sitting_end_reason  as enum ('left', 'switched', 'timeout', 'room_closed');
create type report_reason       as enum ('spam', 'harassment', 'inappropriate_content', 'cheating', 'other');
create type report_status       as enum ('open', 'resolved', 'dismissed');
create type sanction_type       as enum ('warning', 'suspension', 'ban', 'lift');
create type notification_type   as enum (
  'verification_approved', 'verification_rejected',
  'join_request_received', 'join_request_accepted', 'join_request_rejected',
  'session_approved', 'session_rejected', 'session_cancelled', 'session_reminder',
  'connection_request_received', 'connection_request_accepted',
  'resource_approved', 'resource_rejected',
  'rating_received',
  'account_warning'
);

-- -----------------------------------------------------------------------------
-- UMBB structure: faculties -> departments (= the student's "major").
-- One university, so no universities table. Admins add/rename them; to retire
-- one set is_active = false (deleting one that is in use is refused).
-- -----------------------------------------------------------------------------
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
  -- Unique per faculty; this index starts with faculty_id so it also indexes the FK.
  constraint departments_faculty_name_uk unique (faculty_id, name),
  constraint departments_name_ck check (length(btrim(name)) between 2 and 200)
);

insert into faculties (code, name) values
  ('INGM', 'INGM'), ('INIM', 'INIM'), ('INH', 'INH'), ('BOUDOUAOU', 'Boudouaou'), ('INELEC', 'INELEC');

-- Rooms / amphitheatres for on-site sessions (the Create Session location list).
create table locations (
  id         bigint generated always as identity primary key,
  name       text not null,
  faculty_id bigint references faculties (id) on delete restrict,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint locations_name_uk unique (name),
  constraint locations_name_ck check (length(btrim(name)) between 2 and 120)
);
create index locations_faculty_id_idx on locations (faculty_id) where faculty_id is not null;

-- Modules, and the levels each one is taught at ("Analyse 1" is both L1 and ING1).
create table modules (
  id         bigint generated always as identity primary key,
  code       text not null,
  name       text not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint modules_code_uk unique (code),
  constraint modules_name_uk unique (name),
  constraint modules_code_ck check (code ~ '^[A-Z0-9_-]{2,20}$'),
  constraint modules_name_ck check (length(btrim(name)) between 2 and 120)
);

create table module_levels (
  module_id bigint not null references modules (id) on delete cascade,
  level     study_level not null,
  primary key (module_id, level)
);
create index module_levels_level_idx on module_levels (level);

-- -----------------------------------------------------------------------------
-- Users, registration and verification (docs/registration-verification.md)
-- -----------------------------------------------------------------------------
create table users (
  id                  bigint generated always as identity primary key,
  public_id           uuid not null default gen_random_uuid(),
  matricule           text,                    -- login id; NULL only once the account is deleted
  email               text not null,
  full_name           text not null,
  password_hash       text,                    -- NULL for Google-only accounts
  google_sub          text,                    -- Google "sub" claim, never the email
  auth_provider       auth_provider not null default 'email',
  role                user_role not null default 'student',
  status              user_status not null default 'active',
  verification_status review_status not null default 'pending',
  email_verified_at   timestamptz,
  last_login_at       timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  constraint users_public_id_uk  unique (public_id),
  constraint users_google_sub_uk unique (google_sub),
  constraint users_matricule_ck  check (matricule ~ '^\d{8,14}$'),
  -- The API must lowercase/trim e-mails; the DB refuses it otherwise, so
  -- "Ali@x.com" and "ali@x.com" can never become two accounts.
  constraint users_email_normalized_ck check (email = lower(btrim(email))),
  constraint users_email_format_ck     check (email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'),
  constraint users_full_name_ck        check (length(btrim(full_name)) between 2 and 80),
  -- Only bcrypt / argon2 hashes: a plain-text password is refused.
  constraint users_password_hash_ck    check (password_hash ~ '^\$(2[aby]|argon2(id|i|d))\$'),
  -- A live account can always sign in, with the method it was created with.
  constraint users_credentials_ck check (
    deleted_at is not null
    or (matricule is not null and (
         (auth_provider = 'email'  and password_hash is not null) or
         (auth_provider = 'google' and google_sub is not null)))
  ),
  constraint users_admin_approved_ck check (role <> 'admin' or verification_status = 'approved')
);
-- UNIQUE at the database level, not a pre-check: two simultaneous sign-ups
-- with the same matricule/e-mail cannot both succeed. A deleted account frees them.
create unique index users_matricule_uk on users (matricule) where deleted_at is null;
create unique index users_email_uk     on users (email)     where deleted_at is null;
create index users_pending_verification_idx on users (created_at) where verification_status = 'pending';

-- One row per verification attempt: the full audit trail of what was sent and decided.
create table verification_submissions (
  id               bigint generated always as identity primary key,
  user_id          bigint not null references users (id) on delete cascade,
  full_name        text not null,             -- as submitted in THIS attempt
  matricule        text not null,             -- as submitted in THIS attempt
  document_type    document_type not null,
  storage_key      text not null,             -- private storage key, never a public URL
  original_name    text not null,
  mime_type        text not null,
  size_bytes       bigint not null,
  sha256           text not null,
  status           review_status not null default 'pending',
  rejection_reason text,
  submitted_at     timestamptz not null default now(),
  reviewed_at      timestamptz,
  reviewed_by      bigint references users (id) on delete set null,
  constraint verification_submissions_storage_key_uk unique (storage_key),
  constraint verification_submissions_mime_ck   check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  constraint verification_submissions_size_ck   check (size_bytes between 1 and 5 * 1024 * 1024),
  constraint verification_submissions_sha256_ck check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint verification_submissions_matricule_ck check (matricule ~ '^\d{8,14}$'),
  constraint verification_submissions_reviewed_ck check ((status = 'pending') = (reviewed_at is null)),
  constraint verification_submissions_reason_ck check (
    (status = 'rejected' and length(btrim(rejection_reason)) between 10 and 500) or
    (status <> 'rejected' and rejection_reason is null)
  )
);
-- At most one submission waiting for review per student.
create unique index verification_submissions_one_pending_uk on verification_submissions (user_id) where status = 'pending';
create index verification_submissions_user_idx     on verification_submissions (user_id, submitted_at desc);
create index verification_submissions_queue_idx    on verification_submissions (submitted_at, id) where status = 'pending';
create index verification_submissions_reviewed_by_idx on verification_submissions (reviewed_by) where reviewed_by is not null;

-- "Log every access to a student document (who, when, which)."
create table document_access_log (
  id            bigint generated always as identity primary key,
  submission_id bigint not null references verification_submissions (id) on delete cascade,
  admin_id      bigint references users (id) on delete set null,
  accessed_at   timestamptz not null default now()
);
create index document_access_log_submission_idx on document_access_log (submission_id, accessed_at desc);
create index document_access_log_admin_idx      on document_access_log (admin_id) where admin_id is not null;

-- E-mail verification, password reset and e-mail change links. Only a
-- SHA-256 hash of the token is stored: a leaked dump cannot reset passwords.
create table auth_tokens (
  id         bigint generated always as identity primary key,
  user_id    bigint not null references users (id) on delete cascade,
  purpose    token_purpose not null,
  token_hash text not null,
  new_email  text,                             -- only for purpose = 'email_change'
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now(),
  constraint auth_tokens_token_hash_uk unique (token_hash),
  constraint auth_tokens_expiry_ck check (expires_at > created_at),
  constraint auth_tokens_new_email_ck check ((purpose = 'email_change') = (new_email is not null)),
  constraint auth_tokens_new_email_normalized_ck check (new_email = lower(btrim(new_email)))
);
create index auth_tokens_user_id_idx on auth_tokens (user_id, purpose) where used_at is null;

-- Refresh tokens = signed-in devices (Settings -> Privacy -> Devices).
-- Rotation: a used token is revoked and replaced in the same family; reuse
-- of a revoked token means it was stolen -> revoke the whole family.
create table refresh_tokens (
  id           bigint generated always as identity primary key,
  user_id      bigint not null references users (id) on delete cascade,
  family_id    uuid   not null,
  token_hash   text   not null,
  device       device_type,
  browser      text,
  os           text,
  location     text,
  ip_address   inet,
  last_used_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now(),
  constraint refresh_tokens_token_hash_uk unique (token_hash),
  constraint refresh_tokens_expiry_ck check (expires_at > created_at)
);
create index refresh_tokens_user_id_idx   on refresh_tokens (user_id) where revoked_at is null;
create index refresh_tokens_family_id_idx on refresh_tokens (family_id);

-- -----------------------------------------------------------------------------
-- Profile (src/services/profileService.js). profileCompleted is derived:
-- a profile row exists. "faculty" is derived from the department.
-- -----------------------------------------------------------------------------
create table user_profiles (           -- 1:1 with users, so the PK is the FK
  user_id       bigint primary key references users (id) on delete cascade,
  department_id bigint not null references departments (id) on delete restrict,  -- the "major"
  level         study_level not null,
  birthdate     date,
  bio           text,
  avatar_key    text,                   -- storage key of the resized avatar
  version       integer not null default 1,   -- optimistic locking, see 002
  updated_at    timestamptz not null default now(),
  constraint user_profiles_bio_ck       check (bio is null or length(bio) <= 300),
  constraint user_profiles_birthdate_ck check (birthdate >= date '1940-01-01')  -- age 15-80: checked by trigger (002)
);
create index user_profiles_department_id_idx on user_profiles (department_id);

-- "Good at" modules, max 8. Position 1..8 in the key => the 9th is impossible.
create table user_strong_modules (
  user_id   bigint not null references users (id) on delete cascade,
  position  smallint not null,
  module_id bigint not null references modules (id) on delete cascade,
  primary key (user_id, position),
  constraint user_strong_modules_uk unique (user_id, module_id),
  constraint user_strong_modules_position_ck check (position between 1 and 8)
);
create index user_strong_modules_module_id_idx on user_strong_modules (module_id);

-- -----------------------------------------------------------------------------
-- Settings (docs/settings.md). Same validation as validateSettings().
-- -----------------------------------------------------------------------------
create table user_settings (            -- 1:1 with users
  user_id                bigint primary key references users (id) on delete cascade,
  language               app_locale not null default 'en',
  theme                  theme_mode not null default 'system',
  font_size              font_size  not null default 'default',
  reduce_motion          boolean    not null default false,
  daily_goal_minutes     integer    not null default 120,
  weekly_goal_hours      integer    not null default 10,
  swm_confirm_leave      boolean    not null default true,   -- learning.studyWithMe.*
  swm_timer_in_tab       boolean    not null default true,
  swm_show_in_ranking    boolean    not null default true,
  notify_sessions        boolean    not null default true,   -- notifications.*
  notify_reminders       boolean    not null default true,
  notify_friend_requests boolean    not null default true,
  notify_messages        boolean    not null default true,
  notify_study_with_me   boolean    not null default false,
  notify_resources       boolean    not null default true,
  notify_achievements    boolean    not null default true,
  notify_email           boolean    not null default false,
  profile_visibility     audience   not null default 'everyone',   -- privacy.*
  friend_requests        friend_request_policy not null default 'everyone',
  activity_visibility    audience   not null default 'friends',
  stats_visibility       audience   not null default 'friends',
  updated_at             timestamptz not null default now(),
  constraint user_settings_daily_goal_ck  check (daily_goal_minutes between 15 and 720 and daily_goal_minutes % 15 = 0),
  constraint user_settings_weekly_goal_ck check (weekly_goal_hours between 1 and 80),
  constraint user_settings_goals_fit_ck   check (weekly_goal_hours * 60 >= daily_goal_minutes)
);

create table user_favorite_modules (    -- learning.favoriteModules, max 10
  user_id   bigint not null references users (id) on delete cascade,
  position  smallint not null,
  module_id bigint not null references modules (id) on delete cascade,
  primary key (user_id, position),
  constraint user_favorite_modules_uk unique (user_id, module_id),
  constraint user_favorite_modules_position_ck check (position between 1 and 10)
);
create index user_favorite_modules_module_id_idx on user_favorite_modules (module_id);

create table user_learning_goals (      -- learning.goals, max 3, 1-80 chars
  user_id  bigint not null references users (id) on delete cascade,
  position smallint not null,
  goal     text not null,
  primary key (user_id, position),
  constraint user_learning_goals_position_ck check (position between 1 and 3),
  constraint user_learning_goals_goal_ck     check (goal = btrim(goal) and length(goal) between 1 and 80)
);

create table user_study_times (         -- learning.studyTimes
  user_id    bigint not null references users (id) on delete cascade,
  study_time study_time not null,
  primary key (user_id, study_time)
);

-- -----------------------------------------------------------------------------
-- Study sessions (src/services/sessionsService.js)
-- -----------------------------------------------------------------------------
create table study_sessions (
  id               bigint generated always as identity primary key,
  public_id        uuid not null default gen_random_uuid(),
  host_id          bigint not null references users (id) on delete cascade,
  module_id        bigint not null references modules (id),
  level            study_level not null,
  type             session_type not null,
  visibility       session_visibility not null default 'public',  -- private => join requests
  title            text not null,
  description      text not null,
  mode             session_mode not null,
  meeting_url      text,
  location_id      bigint references locations (id),
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,       -- durationMin = ends_at - starts_at
  seats            integer not null,           -- participants, host not counted
  status           session_status not null default 'pending',
  reviewed_by      bigint references users (id) on delete set null,
  reviewed_at      timestamptz,
  rejection_reason text,
  cancelled_at     timestamptz,
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- Derived by the database itself: full-text search for the Explore page.
  search_vector    tsvector generated always as (
                     to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(description, ''))
                   ) stored,
  constraint study_sessions_public_id_uk unique (public_id),
  constraint study_sessions_title_ck     check (length(btrim(title)) between 3 and 100),
  constraint study_sessions_desc_ck      check (length(btrim(description)) between 1 and 500),
  constraint study_sessions_duration_ck  check (ends_at - starts_at between interval '15 minutes' and interval '480 minutes'),
  constraint study_sessions_seats_ck     check (seats between 1 and 200),
  constraint study_sessions_place_ck     check (
    (mode = 'online' and meeting_url ~ '^https?://' and location_id is null) or
    (mode = 'onsite' and location_id is not null and meeting_url is null)
  ),
  constraint study_sessions_rejected_ck  check (status <> 'rejected' or rejection_reason is not null),
  constraint study_sessions_cancelled_ck check ((status = 'cancelled') = (cancelled_at is not null)),
  -- A host cannot have two live sessions at overlapping times, even if two
  -- "create" requests arrive at the same moment.
  constraint study_sessions_host_no_overlap_ex exclude using gist (
    host_id with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status in ('pending', 'approved'))
);
create index study_sessions_host_id_idx     on study_sessions (host_id, starts_at desc);
create index study_sessions_module_id_idx   on study_sessions (module_id);
create index study_sessions_location_id_idx on study_sessions (location_id) where location_id is not null;
create index study_sessions_reviewed_by_idx on study_sessions (reviewed_by) where reviewed_by is not null;
create index study_sessions_explore_idx     on study_sessions (starts_at, id) where status = 'approved';
create index study_sessions_pending_idx     on study_sessions (created_at, id) where status = 'pending';
create index study_sessions_search_idx      on study_sessions using gin (search_vector);

-- Current participants. Seats are enforced by a trigger (002).
create table session_members (
  session_id bigint not null references study_sessions (id) on delete cascade,
  user_id    bigint not null references users (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index session_members_user_id_idx on session_members (user_id, joined_at desc);

-- Join requests (private sessions): who asked, what the host decided.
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
-- At most ONE pending request per student per session (double clicks, two tabs).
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
create index session_messages_session_idx   on session_messages (session_id, id);
create index session_messages_sender_id_idx on session_messages (sender_id);

-- -----------------------------------------------------------------------------
-- Resources (resourcesService.js). The UI's kind "pdf | video | image | link"
-- is derived from kind + mime_type, so it is not stored twice.
-- -----------------------------------------------------------------------------
create table resources (
  id               bigint generated always as identity primary key,
  public_id        uuid not null default gen_random_uuid(),
  uploader_id      bigint not null references users (id) on delete cascade,
  module_id        bigint not null references modules (id),
  session_id       bigint references study_sessions (id) on delete cascade, -- the session it was shared in
  kind             resource_kind not null,
  title            text not null,
  description      text,
  storage_key      text,
  mime_type        text,
  size_bytes       bigint,
  url              text,
  status           review_status not null default 'approved',
  reviewed_by      bigint references users (id) on delete set null,
  reviewed_at      timestamptz,
  rejection_reason text,
  version          integer not null default 1,
  created_at       timestamptz not null default now(),   -- sharedAt
  updated_at       timestamptz not null default now(),
  constraint resources_public_id_uk   unique (public_id),
  constraint resources_storage_key_uk unique (storage_key),
  constraint resources_title_ck       check (length(btrim(title)) between 1 and 150),
  constraint resources_kind_ck        check (
    (kind = 'file' and storage_key is not null and mime_type is not null and size_bytes > 0 and url is null) or
    (kind = 'link' and url ~ '^https?://' and storage_key is null and mime_type is null and size_bytes is null)
  ),
  constraint resources_rejected_ck    check (status <> 'rejected' or rejection_reason is not null)
);
create index resources_uploader_id_idx     on resources (uploader_id, created_at desc);
create index resources_module_id_idx       on resources (module_id);
create index resources_module_approved_idx on resources (module_id, created_at desc) where status = 'approved';
create index resources_session_id_idx      on resources (session_id) where session_id is not null;
create index resources_reviewed_by_idx     on resources (reviewed_by) where reviewed_by is not null;
create index resources_pending_idx         on resources (created_at, id) where status = 'pending';

-- -----------------------------------------------------------------------------
-- Connections (friends) and ratings between students
-- -----------------------------------------------------------------------------
create table connections (
  id           bigint generated always as identity primary key,
  requester_id bigint not null references users (id) on delete cascade,
  addressee_id bigint not null references users (id) on delete cascade,
  status       connection_status not null default 'pending',
  responded_at timestamptz,
  created_at   timestamptz not null default now(),
  constraint connections_not_self_ck  check (requester_id <> addressee_id),
  constraint connections_responded_ck check ((status = 'pending') = (responded_at is null))
);
-- One row per PAIR whatever the direction (A->B and B->A can't both exist).
create unique index connections_pair_uk on connections (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index connections_requester_id_idx on connections (requester_id);
create index connections_addressee_id_idx on connections (addressee_id);

-- One rating per (rater, rated) pair; rating again updates it.
-- average and count are computed with avg()/count(), never stored.
create table student_ratings (
  rater_id   bigint not null references users (id) on delete cascade,
  rated_id   bigint not null references users (id) on delete cascade,
  value      smallint not null,
  comment    text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (rater_id, rated_id),
  constraint student_ratings_value_ck   check (value between 1 and 5),
  constraint student_ratings_comment_ck check (comment is null or length(comment) <= 500),
  constraint student_ratings_not_self_ck check (rater_id <> rated_id)
);
create index student_ratings_rated_id_idx on student_ratings (rated_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Study With Me (docs/study-with-me.md)
-- -----------------------------------------------------------------------------
create table study_rooms (
  id          bigint generated always as identity primary key,
  public_id   uuid not null default gen_random_uuid(),
  title       text not null,
  module_id   bigint not null references modules (id),
  description text not null default '',
  created_by  bigint not null references users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  archived_at timestamptz,               -- nobody studied there for 24 h
  constraint study_rooms_public_id_uk unique (public_id),
  constraint study_rooms_title_ck     check (length(btrim(title)) between 3 and 60),
  constraint study_rooms_desc_ck      check (length(description) <= 140)
);
create index study_rooms_module_id_idx  on study_rooms (module_id);
create index study_rooms_created_by_idx on study_rooms (created_by, created_at desc);
create index study_rooms_open_idx       on study_rooms (created_at) where archived_at is null;

-- Append-only history: leaving only fills left_at / end_reason.
-- All times come from the database clock (now()), never from the client.
create table study_sittings (
  id                bigint generated always as identity primary key,
  room_id           bigint not null references study_rooms (id) on delete cascade,
  student_id        bigint not null references users (id) on delete cascade,
  joined_at         timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  left_at           timestamptz,
  end_reason        sitting_end_reason,
  constraint study_sittings_left_ck      check (left_at is null or left_at >= joined_at),
  constraint study_sittings_heartbeat_ck check (last_heartbeat_at >= joined_at),
  constraint study_sittings_closed_ck    check ((left_at is null) = (end_reason is null))
);
-- At most ONE open sitting per student, in this room or any other.
create unique index study_sittings_one_open_uk     on study_sittings (student_id) where left_at is null;
create index study_sittings_room_idx               on study_sittings (room_id, student_id);
create index study_sittings_student_idx            on study_sittings (student_id, joined_at desc);
create index study_sittings_open_heartbeat_idx     on study_sittings (last_heartbeat_at) where left_at is null;

-- -----------------------------------------------------------------------------
-- Notifications: they reference rows instead of copying text, so the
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
  submission_id   bigint references verification_submissions (id) on delete cascade,
  read_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index notifications_recipient_idx     on notifications (recipient_id, id desc);
create index notifications_unread_idx        on notifications (recipient_id) where read_at is null;
create index notifications_actor_id_idx      on notifications (actor_id)        where actor_id is not null;
create index notifications_session_id_idx    on notifications (session_id)      where session_id is not null;
create index notifications_join_request_idx  on notifications (join_request_id) where join_request_id is not null;
create index notifications_connection_id_idx on notifications (connection_id)   where connection_id is not null;
create index notifications_resource_id_idx   on notifications (resource_id)     where resource_id is not null;
create index notifications_submission_id_idx on notifications (submission_id)   where submission_id is not null;

-- -----------------------------------------------------------------------------
-- Moderation
-- -----------------------------------------------------------------------------
create table reports (
  id               bigint generated always as identity primary key,
  reporter_id      bigint not null references users (id) on delete cascade,
  -- Exactly one target; the target type is deduced from which column is set.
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

-- users.status is the CURRENT state; this table is the history of why.
create table user_sanctions (
  id         bigint generated always as identity primary key,
  user_id    bigint not null references users (id) on delete cascade,
  issued_by  bigint references users (id) on delete set null,
  type       sanction_type not null,
  reason     text not null,
  report_id  bigint references reports (id) on delete set null,
  ends_at    timestamptz,
  created_at timestamptz not null default now(),
  constraint user_sanctions_reason_ck   check (length(btrim(reason)) between 3 and 1000),
  constraint user_sanctions_ends_at_ck  check ((type = 'suspension') = (ends_at is not null)),
  constraint user_sanctions_not_self_ck check (issued_by is distinct from user_id)
);
create index user_sanctions_user_id_idx   on user_sanctions (user_id, created_at desc);
create index user_sanctions_issued_by_idx on user_sanctions (issued_by) where issued_by is not null;
create index user_sanctions_report_id_idx on user_sanctions (report_id) where report_id is not null;

-- -----------------------------------------------------------------------------
-- Platform settings: one row (the boolean PK can only be TRUE).
-- -----------------------------------------------------------------------------
create table platform_settings (
  id                        boolean primary key default true,
  require_session_approval  boolean not null default false,  -- scheduled sessions only; instant ones start now
  require_resource_approval boolean not null default false,
  max_upload_size_mb        integer not null default 10,
  max_session_resources     integer not null default 10,
  max_study_rooms_per_day   integer not null default 3,
  updated_by                bigint references users (id) on delete set null,
  updated_at                timestamptz not null default now(),
  constraint platform_settings_single_row_ck check (id),
  constraint platform_settings_upload_ck     check (max_upload_size_mb between 1 and 100),
  constraint platform_settings_resources_ck  check (max_session_resources between 1 and 50),
  constraint platform_settings_rooms_ck      check (max_study_rooms_per_day between 1 and 50)
);
create index platform_settings_updated_by_idx on platform_settings (updated_by);
insert into platform_settings default values;

-- -----------------------------------------------------------------------------
-- Take back privileges the API does not need (granted by default in 000).
-- -----------------------------------------------------------------------------
revoke update, delete on user_sanctions, reports, document_access_log from tanawar_app;  -- audit trail
grant update (status, handled_by, handled_at, resolution_note) on reports to tanawar_app;
revoke insert, delete on platform_settings from tanawar_app;                             -- single row
revoke delete on study_sittings from tanawar_app;                                       -- append-only history
-- What a student submitted can never be edited afterwards, only reviewed.
revoke update on verification_submissions from tanawar_app;
grant update (status, rejection_reason, reviewed_at, reviewed_by) on verification_submissions to tanawar_app;
-- users: only these columns may change, and accounts are never hard-deleted
-- (delete_account() anonymises them instead).
revoke update, delete on users from tanawar_app;
grant update (matricule, email, full_name, password_hash, google_sub, role, status,
              verification_status, email_verified_at, last_login_at, updated_at,
              deleted_at) on users to tanawar_app;

commit;
