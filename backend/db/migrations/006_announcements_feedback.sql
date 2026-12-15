-- =============================================================================
-- Announcements, feedback and analytics (docs/announcements-feedback.md, docs/analytics.md).
-- Run as tanawar_owner, after 005. Safe to run more than once.
--   psql "postgres://tanawar_owner:...@localhost/tanawar" -f db/migrations/006_announcements_feedback.sql
-- =============================================================================

begin;
set local search_path = tanawar, public;

do $$ begin create type announcement_category as enum ('general', 'academic', 'event', 'maintenance', 'resources');
exception when duplicate_object then null; end $$;
do $$ begin create type announcement_priority as enum ('normal', 'important', 'urgent');
exception when duplicate_object then null; end $$;
do $$ begin create type announcement_status as enum ('draft', 'published', 'unpublished');
exception when duplicate_object then null; end $$;
do $$ begin create type feedback_type as enum ('feedback', 'suggestion', 'bug');
exception when duplicate_object then null; end $$;
do $$ begin create type feedback_status as enum ('new', 'in_progress', 'resolved', 'closed');
exception when duplicate_object then null; end $$;

-- ----- Announcements ---------------------------------------------------------------------------------------------
-- Audience: every student when both audience columns are empty; otherwise a student must match the faculty (if set)
-- AND one of the levels (if any). "Expired" is not stored: it is expires_at <= now(), so nothing has to run to expire one.
create table if not exists announcements (
  id                  bigint generated always as identity primary key,
  public_id           uuid not null default gen_random_uuid(),
  title               text not null,
  body                text not null,
  category            announcement_category not null default 'general',
  priority            announcement_priority not null default 'normal',
  status              announcement_status   not null default 'draft',
  audience_faculty_id bigint references faculties (id) on delete restrict,
  audience_levels     study_level[] not null default '{}',
  published_at        timestamptz,
  expires_at          timestamptz,
  created_by          bigint references users (id) on delete set null,
  updated_by          bigint references users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint announcements_public_id_uk unique (public_id),
  constraint announcements_title_ck     check (length(btrim(title)) between 3 and 120),
  constraint announcements_body_ck      check (length(btrim(body)) between 1 and 2000),
  constraint announcements_published_ck check (status = 'draft' or published_at is not null),
  constraint announcements_expiry_ck    check (expires_at is null or published_at is null or expires_at > published_at)
);
-- What the student dashboard reads.
create index if not exists announcements_live_idx on announcements (published_at desc) where status = 'published';
create index if not exists announcements_created_idx on announcements (created_at desc, id desc);
create index if not exists announcements_faculty_idx on announcements (audience_faculty_id) where audience_faculty_id is not null;
create index if not exists announcements_created_by_idx on announcements (created_by) where created_by is not null;
create index if not exists announcements_updated_by_idx on announcements (updated_by) where updated_by is not null;

-- ----- Feedback: what students tell the team back ----------------------------------------------------------------
create table if not exists feedback (
  id         bigint generated always as identity primary key,
  public_id  uuid not null default gen_random_uuid(),
  user_id    bigint not null references users (id) on delete cascade,
  type       feedback_type   not null,
  subject    text not null,
  message    text not null,
  status     feedback_status not null default 'new',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint feedback_public_id_uk unique (public_id),
  constraint feedback_subject_ck   check (length(btrim(subject)) between 3 and 120),
  constraint feedback_message_ck    check (length(btrim(message)) between 10 and 2000)
);
create index if not exists feedback_queue_idx on feedback (status, created_at desc);
create index if not exists feedback_user_idx  on feedback (user_id, created_at desc);
create index if not exists feedback_created_idx on feedback (created_at desc, id desc);

-- Replies from the team. Append-only: a reply is never edited or removed, so the student always sees what they were told.
create table if not exists feedback_responses (
  id          bigint generated always as identity primary key,
  feedback_id bigint not null references feedback (id) on delete cascade,
  author_id   bigint references users (id) on delete set null,
  author_name text not null,                   -- as it was then
  message     text not null,
  created_at  timestamptz not null default now(),
  constraint feedback_responses_message_ck check (length(btrim(message)) between 1 and 2000)
);
create index if not exists feedback_responses_feedback_idx on feedback_responses (feedback_id, created_at);
create index if not exists feedback_responses_author_idx   on feedback_responses (author_id) where author_id is not null;
revoke update, delete on feedback_responses from tanawar_app;

-- Analytics reads these by date.
create index if not exists users_created_at_idx           on users (created_at);
create index if not exists study_sessions_starts_at_idx   on study_sessions (starts_at);
create index if not exists resources_created_at_idx       on resources (created_at);

-- ----- The audit log learns the new areas ------------------------------------------------------------------------
alter table admin_audit_log drop constraint if exists admin_audit_log_category_ck;
alter table admin_audit_log add constraint admin_audit_log_category_ck
  check (category in ('students', 'sessions', 'operators', 'settings', 'announcements', 'feedback', 'analytics'));

grant select, insert, update, delete on announcements to tanawar_app;
grant select, insert, update on feedback to tanawar_app;
grant select, insert on feedback_responses to tanawar_app;

commit;
