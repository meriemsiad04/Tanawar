-- =============================================================================
-- 009_moderation.sql: internal notes on sessions (Admin > Sessions > a session > Notes). Append-only: operators add
-- notes, nobody edits or deletes them. Student reports use the `reports` table of 001 (src/moderation/reports.js).
-- Safe to run more than once. Run as tanawar_owner, after 001-008.
-- =============================================================================
begin;

set local search_path = tanawar, public;

create table if not exists session_admin_notes (
  id          bigint generated always as identity primary key,
  session_id  bigint not null references study_sessions (id) on delete cascade,
  author_id   bigint references users (id) on delete set null,
  author_name text not null,               -- kept if the operator's account is removed
  text        text not null,
  created_at  timestamptz not null default now(),
  constraint session_admin_notes_text_ck check (length(btrim(text)) between 1 and 2000)
);
create index if not exists session_admin_notes_session_idx on session_admin_notes (session_id, created_at);

grant select, insert on session_admin_notes to tanawar_app;
revoke update, delete on session_admin_notes from tanawar_app;

commit;
