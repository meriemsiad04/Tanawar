-- =============================================================================
-- 010_file_storage.sql: uploaded files kept in the database, for hosts without a persistent disk
-- (FILE_STORAGE=database, see src/storage.js). With the default FILE_STORAGE=disk the table stays empty.
-- Safe to run more than once. Run as tanawar_owner, after 001-009.
-- =============================================================================
begin;

set local search_path = tanawar, public;

create table if not exists stored_files (
  key        text primary key,            -- "verification/<uuid>.pdf", "avatars/<uuid>.png", "resources/<uuid>.pdf"
  data       bytea not null,
  size_bytes integer not null,
  created_at timestamptz not null default now(),
  constraint stored_files_key_ck check (key ~ '^(verification|avatars|resources)/[A-Za-z0-9._-]+$'),
  constraint stored_files_size_ck check (size_bytes between 1 and 60 * 1024 * 1024)
);

grant select, insert, delete on stored_files to tanawar_app;
revoke update on stored_files from tanawar_app;

commit;
