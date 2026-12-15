-- =============================================================================
-- 007_platform_settings.sql: the platform settings of Admin > Settings that 001 does not have
-- (src/system/settings.js; keys = SETTINGS_SECTIONS in src/services/adminSystemService.js).
-- Defaults = what the platform does today. Columns reused from 001: require_session_approval,
-- require_resource_approval, max_upload_size_mb (resources), max_study_rooms_per_day.
-- Safe to run more than once. Run as tanawar_owner, after 001-006.
-- =============================================================================
begin;

set local search_path = tanawar, public;

alter table platform_settings
  add column if not exists registration_open         boolean not null default true,
  add column if not exists google_sign_up            boolean not null default true,
  add column if not exists accepted_documents        document_type[] not null default '{student_card,enrollment_certificate}',
  add column if not exists max_document_mb           integer not null default 5,
  add column if not exists max_verification_attempts integer not null default 5,
  add column if not exists instant_sessions          boolean not null default true,
  add column if not exists max_seats                 integer not null default 200,
  add column if not exists max_duration_min          integer not null default 480,
  add column if not exists study_rooms_enabled       boolean not null default true,
  add column if not exists maintenance_mode          boolean not null default false,
  add column if not exists maintenance_message       text not null default '',
  add column if not exists support_email             text not null default '';

alter table platform_settings
  drop constraint if exists platform_settings_documents_ck,
  drop constraint if exists platform_settings_doc_size_ck,
  drop constraint if exists platform_settings_attempts_ck,
  drop constraint if exists platform_settings_seats_ck,
  drop constraint if exists platform_settings_duration_ck,
  drop constraint if exists platform_settings_message_ck,
  drop constraint if exists platform_settings_maintenance_ck,
  drop constraint if exists platform_settings_support_ck,
  add constraint platform_settings_documents_ck   check (cardinality(accepted_documents) between 1 and 2),
  add constraint platform_settings_doc_size_ck    check (max_document_mb between 1 and 20),
  add constraint platform_settings_attempts_ck    check (max_verification_attempts between 1 and 10),
  add constraint platform_settings_seats_ck       check (max_seats between 1 and 200),
  add constraint platform_settings_duration_ck    check (max_duration_min between 15 and 480),
  add constraint platform_settings_message_ck     check (length(maintenance_message) <= 200),
  add constraint platform_settings_maintenance_ck check (not maintenance_mode or length(btrim(maintenance_message)) > 0),
  add constraint platform_settings_support_ck     check (support_email = '' or support_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$');

-- Verification documents can be as large as the biggest "Maximum document size" (20 MB); the API applies the setting.
alter table verification_submissions
  drop constraint if exists verification_submissions_size_ck,
  add constraint verification_submissions_size_ck check (size_bytes between 1 and 20 * 1024 * 1024);

commit;
