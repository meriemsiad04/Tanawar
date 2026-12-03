-- =============================================================================
-- 002_functions.sql — triggers (rules the DB enforces on every write) and
-- functions for multi-step operations that must be atomic. Run as tanawar_owner.
--
-- CONCURRENCY STRATEGY
--  1. Constraints first. UNIQUE / EXCLUDE / CHECK are race-proof by design:
--     two concurrent transactions can never both succeed against them.
--  2. Conditional updates: "update ... where id = $1 and status = 'pending'".
--     Only one of two concurrent requests matches; the other updates 0 rows.
--  3. Row locks for "check then write" rules (seats, resources per session,
--     rooms per day, one sitting per student): lock the parent row with
--     FOR NO KEY UPDATE, then count, then write. Requests on the SAME parent
--     wait in line; everything else runs in parallel.
--  4. Lock order: users row -> study_sessions row -> child rows. Same order
--     everywhere = no deadlocks.
--  5. Each function runs in ONE transaction: if any step fails, everything
--     is rolled back (atomicity), including the notification it creates.
--  6. Optimistic locking (version column) for edit forms.
--  7. Times come from the database clock (now()), never from the client.
--
-- ERRORS (node-postgres: err.code / err.message)
--   err.code    TW400 bad input · TW403 forbidden · TW404 not found
--               TW409 conflict  · TW429 limit reached
--   err.message the frontend's error code: 'MATRICULE_TAKEN', 'SESSION_FULL',
--               'ALREADY_REVIEWED', 'NOT_IN_ROOM', 'ROOM_LIMIT', ...
-- =============================================================================

begin;

set local search_path = tanawar, public;

-- -----------------------------------------------------------------------------
-- Generic triggers
-- -----------------------------------------------------------------------------
create function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Optimistic locking: the API updates "... where id = $1 and version = $2";
-- 0 rows => someone saved first => 409. The version always grows by one.
create function bump_version() returns trigger
language plpgsql as $$
begin
  new.version := old.version + 1;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['faculties', 'departments', 'locations', 'modules', 'users', 'user_profiles',
                           'user_settings', 'study_sessions', 'resources', 'student_ratings', 'platform_settings']
  loop
    execute format('create trigger %I before update on %I for each row execute function set_updated_at()', t || '_updated_at', t);
  end loop;
  foreach t in array array['user_profiles', 'study_sessions', 'resources']
  loop
    execute format('create trigger %I before update on %I for each row execute function bump_version()', t || '_version', t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Who may act: an active, approved account (docs: "every other student
-- endpoint must answer 403 VERIFICATION_PENDING | VERIFICATION_REJECTED").
-- The API middleware checks this too; the DB repeats it as a last line.
-- -----------------------------------------------------------------------------
create function assert_active_member(p_user_id bigint) returns void
language plpgsql stable as $$
declare
  v_user users%rowtype;
begin
  select * into v_user from users where id = p_user_id;
  if not found or v_user.deleted_at is not null then
    raise exception 'USER_NOT_FOUND' using errcode = 'TW404';
  end if;
  if v_user.status <> 'active' then
    raise exception 'ACCOUNT_SUSPENDED' using errcode = 'TW403';
  end if;
  if v_user.verification_status = 'pending' then
    raise exception 'VERIFICATION_PENDING' using errcode = 'TW403';
  end if;
  if v_user.verification_status = 'rejected' then
    raise exception 'VERIFICATION_REJECTED' using errcode = 'TW403';
  end if;
end $$;

create function assert_admin(p_user_id bigint) returns void
language plpgsql stable as $$
begin
  if not exists (select 1 from users where id = p_user_id and role = 'admin' and status = 'active' and deleted_at is null) then
    raise exception 'ADMIN_ONLY' using errcode = 'TW403';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Profiles
-- -----------------------------------------------------------------------------
create function user_profiles_before_write() returns trigger
language plpgsql as $$
begin
  if new.birthdate is not null
     and (new.birthdate > current_date - interval '15 years' or new.birthdate < current_date - interval '80 years') then
    raise exception 'INVALID_AGE' using errcode = 'TW400';
  end if;
  return new;
end $$;
create trigger user_profiles_rules before insert or update on user_profiles for each row execute function user_profiles_before_write();

-- -----------------------------------------------------------------------------
-- study_sessions rules
-- -----------------------------------------------------------------------------
create function study_sessions_before_insert() returns trigger
language plpgsql as $$
declare
  v_settings platform_settings%rowtype;
  v_duration interval;
begin
  perform assert_active_member(new.host_id);
  select * into v_settings from platform_settings;

  if not exists (select 1 from module_levels ml join modules m on m.id = ml.module_id
                  where ml.module_id = new.module_id and ml.level = new.level and m.is_active) then
    raise exception 'MODULE_NOT_AT_LEVEL' using errcode = 'TW400';
  end if;
  if new.location_id is not null and not exists (select 1 from locations where id = new.location_id and is_active) then
    raise exception 'LOCATION_NOT_FOUND' using errcode = 'TW400';
  end if;

  if new.type = 'instant' then
    -- An instant session starts now (database clock), keeping its duration,
    -- and needs no approval.
    v_duration    := new.ends_at - new.starts_at;
    new.starts_at := now();
    new.ends_at   := now() + v_duration;
    new.status    := 'approved';
  else
    if new.starts_at <= now() then
      raise exception 'SESSION_MUST_START_IN_FUTURE' using errcode = 'TW400';
    end if;
    new.status := case when v_settings.require_session_approval then 'pending' else 'approved' end::session_status;
  end if;

  new.reviewed_by := null;
  new.reviewed_at := null;
  new.rejection_reason := null;
  new.cancelled_at := null;
  return new;
end $$;

create function study_sessions_before_update() returns trigger
language plpgsql as $$
declare
  v_members integer;
begin
  if old.status in ('rejected', 'cancelled', 'completed') then
    raise exception 'SESSION_IS_CLOSED' using errcode = 'TW409';
  end if;
  if new.host_id <> old.host_id or new.type <> old.type then
    raise exception 'SESSION_FIELD_IS_IMMUTABLE' using errcode = 'TW400';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'pending'  and new.status in ('approved', 'rejected', 'cancelled'))
    or (old.status = 'approved' and new.status in ('cancelled', 'completed'))
  ) then
    raise exception 'INVALID_SESSION_STATUS_CHANGE' using errcode = 'TW409';
  end if;

  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.cancelled_at := now();
  end if;

  -- This UPDATE already locks the row, so no member can be added meanwhile.
  if new.seats < old.seats then
    select count(*) into v_members from session_members where session_id = new.id;
    if new.seats < v_members then
      raise exception 'SEATS_BELOW_PARTICIPANTS' using errcode = 'TW409';
    end if;
  end if;
  return new;
end $$;

create trigger study_sessions_insert_rules before insert on study_sessions for each row execute function study_sessions_before_insert();
create trigger study_sessions_update_rules before update on study_sessions for each row execute function study_sessions_before_update();

-- -----------------------------------------------------------------------------
-- session_members: seats can NEVER be exceeded, whatever code path inserts.
-- -----------------------------------------------------------------------------
create function session_members_before_insert() returns trigger
language plpgsql as $$
declare
  v_session study_sessions%rowtype;
  v_members integer;
begin
  -- REPEATABLE READ would count from an old snapshot and could overflow.
  if current_setting('transaction_isolation') = 'repeatable read' then
    raise exception 'use read committed or serializable isolation' using errcode = 'TW400';
  end if;

  perform assert_active_member(new.user_id);

  -- Concurrent joins on the SAME session queue here, one at a time.
  -- FOR NO KEY UPDATE does not block inserts that only reference the session.
  select * into v_session from study_sessions where id = new.session_id for no key update;

  if v_session.status <> 'approved' or v_session.ends_at <= now() then
    raise exception 'SESSION_NOT_OPEN' using errcode = 'TW409';
  end if;
  if v_session.host_id = new.user_id then
    raise exception 'HOST_CANNOT_JOIN' using errcode = 'TW400';
  end if;

  -- New statement => fresh snapshot => sees members committed before us.
  select count(*) into v_members from session_members where session_id = new.session_id;
  if v_members >= v_session.seats then
    raise exception 'SESSION_FULL' using errcode = 'TW409';
  end if;
  return new;
end $$;
create trigger session_members_seats before insert on session_members for each row execute function session_members_before_insert();

-- -----------------------------------------------------------------------------
-- State machines
-- -----------------------------------------------------------------------------
create function join_requests_before_update() returns trigger
language plpgsql as $$
begin
  if new.session_id <> old.session_id or new.user_id <> old.user_id then
    raise exception 'JOIN_REQUEST_IS_IMMUTABLE' using errcode = 'TW400';
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'pending' then
      raise exception 'JOIN_REQUEST_NOT_PENDING' using errcode = 'TW409';
    end if;
    new.decided_at := now();
  end if;
  return new;
end $$;
create trigger join_requests_update_rules before update on join_requests for each row execute function join_requests_before_update();

create function connections_before_update() returns trigger
language plpgsql as $$
begin
  if new.requester_id <> old.requester_id or new.addressee_id <> old.addressee_id then
    raise exception 'CONNECTION_IS_IMMUTABLE' using errcode = 'TW400';
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'pending' then
      raise exception 'CONNECTION_NOT_PENDING' using errcode = 'TW409';
    end if;
    new.responded_at := now();
  end if;
  return new;
end $$;
create trigger connections_update_rules before update on connections for each row execute function connections_before_update();

-- -----------------------------------------------------------------------------
-- Resources: only participants attach to a session, max N per session.
-- -----------------------------------------------------------------------------
create function resources_before_insert() returns trigger
language plpgsql as $$
declare
  v_settings platform_settings%rowtype;
  v_host_id  bigint;
  v_count    integer;
begin
  perform assert_active_member(new.uploader_id);
  select * into v_settings from platform_settings;

  if new.kind = 'file' and new.size_bytes > v_settings.max_upload_size_mb::bigint * 1024 * 1024 then
    raise exception 'FILE_TOO_LARGE' using errcode = 'TW400';
  end if;

  if new.session_id is not null then
    select host_id into v_host_id from study_sessions where id = new.session_id for no key update;
    if v_host_id is distinct from new.uploader_id
       and not exists (select 1 from session_members where session_id = new.session_id and user_id = new.uploader_id) then
      raise exception 'NOT_A_PARTICIPANT' using errcode = 'TW403';
    end if;
    select count(*) into v_count from resources where session_id = new.session_id;
    if v_count >= v_settings.max_session_resources then
      raise exception 'TOO_MANY_RESOURCES' using errcode = 'TW429';
    end if;
  end if;

  new.status := case when v_settings.require_resource_approval then 'pending' else 'approved' end::review_status;
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.rejection_reason := null;
  return new;
end $$;

create function resources_before_update() returns trigger
language plpgsql as $$
begin
  if new.status is distinct from old.status and not (
       (old.status = 'pending'  and new.status in ('approved', 'rejected'))
    or (old.status = 'approved' and new.status = 'rejected')   -- takedown
  ) then
    raise exception 'INVALID_RESOURCE_STATUS_CHANGE' using errcode = 'TW409';
  end if;
  return new;
end $$;
create trigger resources_insert_rules before insert on resources for each row execute function resources_before_insert();
create trigger resources_update_rules before update on resources for each row execute function resources_before_update();

-- -----------------------------------------------------------------------------
-- Ratings
-- -----------------------------------------------------------------------------
create function student_ratings_before_write() returns trigger
language plpgsql as $$
begin
  perform assert_active_member(new.rater_id);
  if not exists (select 1 from users where id = new.rated_id and role = 'student' and deleted_at is null) then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'TW404';
  end if;
  return new;
end $$;
create trigger student_ratings_rules before insert or update on student_ratings for each row execute function student_ratings_before_write();

-- -----------------------------------------------------------------------------
-- Notifications respect the recipient's settings ("the server must not
-- create notifications the student turned off"). Returning NULL from a
-- BEFORE trigger silently skips the insert. Account/security ones always go.
-- -----------------------------------------------------------------------------
create function notifications_before_insert() returns trigger
language plpgsql as $$
declare
  s user_settings%rowtype;
begin
  select * into s from user_settings where user_id = new.recipient_id;
  if not found then
    return new;
  end if;
  if (new.type in ('join_request_received', 'join_request_accepted', 'join_request_rejected',
                   'session_approved', 'session_rejected', 'session_cancelled') and not s.notify_sessions)
  or (new.type = 'session_reminder' and not s.notify_reminders)
  or (new.type in ('connection_request_received', 'connection_request_accepted') and not s.notify_friend_requests)
  or (new.type in ('resource_approved', 'resource_rejected') and not s.notify_resources)
  or (new.type = 'rating_received' and not s.notify_achievements) then
    return null;
  end if;
  return new;
end $$;
create trigger notifications_preferences before insert on notifications for each row execute function notifications_before_insert();

-- -----------------------------------------------------------------------------
-- Study With Me rules
-- -----------------------------------------------------------------------------
create function study_rooms_before_insert() returns trigger
language plpgsql as $$
declare
  v_limit integer;
  v_count integer;
begin
  perform assert_active_member(new.created_by);
  if not exists (select 1 from modules where id = new.module_id and is_active) then
    raise exception 'MODULE_NOT_FOUND' using errcode = 'TW400';
  end if;

  -- "3 rooms / student / 24 h": lock this student's row so two simultaneous
  -- creates are counted one after the other.
  perform 1 from users where id = new.created_by for no key update;
  select max_study_rooms_per_day into v_limit from platform_settings;
  select count(*) into v_count from study_rooms
   where created_by = new.created_by and created_at > now() - interval '24 hours';
  if v_count >= v_limit then
    raise exception 'ROOM_LIMIT' using errcode = 'TW429';
  end if;

  new.created_at  := now();
  new.archived_at := null;
  return new;
end $$;
create trigger study_rooms_insert_rules before insert on study_rooms for each row execute function study_rooms_before_insert();

-- Sittings: timestamps always from the database clock.
create function study_sittings_before_insert() returns trigger
language plpgsql as $$
begin
  new.joined_at         := now();
  new.last_heartbeat_at := now();
  new.left_at           := null;
  new.end_reason        := null;
  return new;
end $$;
create trigger study_sittings_insert_rules before insert on study_sittings for each row execute function study_sittings_before_insert();

-- History is never rewritten: joined_at never changes, a heartbeat is always
-- "now", and a closed sitting stays closed (at now() or at its last heartbeat).
create function study_sittings_before_update() returns trigger
language plpgsql as $$
begin
  if new.room_id <> old.room_id or new.student_id <> old.student_id or new.joined_at <> old.joined_at then
    raise exception 'SITTING_IS_IMMUTABLE' using errcode = 'TW400';
  end if;
  if old.left_at is not null and (new.left_at is distinct from old.left_at or new.end_reason is distinct from old.end_reason
                                  or new.last_heartbeat_at <> old.last_heartbeat_at) then
    raise exception 'SITTING_IS_CLOSED' using errcode = 'TW409';
  end if;
  if new.last_heartbeat_at <> old.last_heartbeat_at and new.last_heartbeat_at <> now() then
    raise exception 'HEARTBEAT_MUST_BE_NOW' using errcode = 'TW400';
  end if;
  if new.left_at is not null and new.left_at not in (now(), old.last_heartbeat_at) then
    raise exception 'LEFT_AT_MUST_BE_NOW_OR_LAST_HEARTBEAT' using errcode = 'TW400';
  end if;
  return new;
end $$;
create trigger study_sittings_update_rules before update on study_sittings for each row execute function study_sittings_before_update();

-- Rule 4: a sitting without a heartbeat for 90 s has ended at its last
-- heartbeat. Every read goes through this view, so nobody is ever shown as
-- studying after they left, even before the sweep job runs.
create view study_sittings_effective as
select s.id, s.room_id, s.student_id, s.joined_at, s.last_heartbeat_at,
       case
         when s.left_at is not null then s.left_at
         when s.last_heartbeat_at < now() - interval '90 seconds' then s.last_heartbeat_at
       end as left_at,
       case
         when s.left_at is not null then s.end_reason
         when s.last_heartbeat_at < now() - interval '90 seconds' then 'timeout'::sitting_end_reason
       end as end_reason,
       (s.left_at is null and s.last_heartbeat_at >= now() - interval '90 seconds') as is_open
  from study_sittings s;

-- =============================================================================
-- Atomic operations called by the API:  select register_user($1, $2, ...)
-- Every function receives the id of the logged-in user and checks
-- permissions itself (defence in depth).
-- =============================================================================

-- Map a unique violation on users to the frontend's error code.
create function raise_users_conflict(p_constraint text) returns void
language plpgsql as $$
begin
  if p_constraint = 'users_matricule_uk' then
    raise exception 'MATRICULE_TAKEN' using errcode = 'TW409';
  elsif p_constraint = 'users_email_uk' then
    raise exception 'EMAIL_TAKEN' using errcode = 'TW409';
  elsif p_constraint = 'users_google_sub_uk' then
    raise exception 'GOOGLE_ACCOUNT_EXISTS' using errcode = 'TW409';
  end if;
  raise exception 'UNIQUE_VIOLATION %', p_constraint using errcode = '23505';
end $$;

-- ----- Registration & verification -------------------------------------------

-- POST /auth/register: account + settings + first submission, all or nothing.
create function register_user(
  p_method        auth_provider,
  p_email         text,
  p_password_hash text,          -- method 'email'
  p_google_sub    text,          -- method 'google' (from the verified ID token)
  p_full_name     text,
  p_matricule     text,
  p_document_type document_type,
  p_storage_key   text,
  p_original_name text,
  p_mime_type     text,
  p_size_bytes    bigint,
  p_sha256        text
) returns bigint
language plpgsql as $$
declare
  v_user_id    bigint;
  v_constraint text;
begin
  begin
    insert into users (email, full_name, matricule, auth_provider, password_hash, google_sub, email_verified_at)
    values (p_email, p_full_name, p_matricule, p_method,
            case when p_method = 'email'  then p_password_hash end,
            case when p_method = 'google' then p_google_sub end,
            case when p_method = 'google' then now() end)          -- Google checked email_verified
    returning id into v_user_id;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    perform raise_users_conflict(v_constraint);
  end;

  insert into user_settings (user_id) values (v_user_id);

  insert into verification_submissions (user_id, full_name, matricule, document_type, storage_key,
                                        original_name, mime_type, size_bytes, sha256)
  values (v_user_id, p_full_name, p_matricule, p_document_type, p_storage_key,
          p_original_name, p_mime_type, p_size_bytes, p_sha256);

  return v_user_id;
end $$;

-- POST /students/me/verification: only from 'rejected'. May fix a typo in
-- the matricule, under the same UNIQUE constraint, in the same transaction.
create function resubmit_verification(
  p_user_id       bigint,
  p_full_name     text,
  p_matricule     text,
  p_document_type document_type,
  p_storage_key   text,
  p_original_name text,
  p_mime_type     text,
  p_size_bytes    bigint,
  p_sha256        text
) returns bigint
language plpgsql as $$
declare
  v_submission_id bigint;
  v_constraint    text;
begin
  begin
    update users
       set full_name = p_full_name, matricule = p_matricule, verification_status = 'pending'
     where id = p_user_id and verification_status = 'rejected' and deleted_at is null;
    if not found then
      raise exception 'NOT_REJECTED' using errcode = 'TW409';
    end if;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    perform raise_users_conflict(v_constraint);
  end;

  insert into verification_submissions (user_id, full_name, matricule, document_type, storage_key,
                                        original_name, mime_type, size_bytes, sha256)
  values (p_user_id, p_full_name, p_matricule, p_document_type, p_storage_key,
          p_original_name, p_mime_type, p_size_bytes, p_sha256)
  returning id into v_submission_id;
  return v_submission_id;
end $$;

-- POST /admin/registrations/:id/approve | reject. Two admins at once:
-- only the first matches status = 'pending', the second gets ALREADY_REVIEWED.
create function review_registration(p_submission_id bigint, p_admin_id bigint, p_approve boolean, p_reason text default null)
returns void
language plpgsql as $$
declare
  v_user_id bigint;
begin
  perform assert_admin(p_admin_id);
  if not p_approve and (p_reason is null or length(btrim(p_reason)) not between 10 and 500) then
    raise exception 'VALIDATION_ERROR' using errcode = 'TW400', detail = 'reason: 10 to 500 characters';
  end if;

  update verification_submissions
     set status           = case when p_approve then 'approved' else 'rejected' end::review_status,
         reviewed_at      = now(),
         reviewed_by      = p_admin_id,
         rejection_reason = case when p_approve then null else btrim(p_reason) end
   where id = p_submission_id and status = 'pending'
  returning user_id into v_user_id;
  if not found then
    raise exception 'ALREADY_REVIEWED' using errcode = 'TW409';
  end if;

  update users
     set verification_status = case when p_approve then 'approved' else 'rejected' end::review_status
   where id = v_user_id;

  insert into notifications (recipient_id, type, actor_id, submission_id)
  values (v_user_id,
          case when p_approve then 'verification_approved' else 'verification_rejected' end::notification_type,
          p_admin_id, p_submission_id);
end $$;

-- GET /admin/registrations/:id/document: check the role and log the access
-- in the same call, before the API streams the file.
create function log_document_access(p_submission_id bigint, p_admin_id bigint)
returns text
language plpgsql as $$
declare
  v_storage_key text;
begin
  perform assert_admin(p_admin_id);
  select storage_key into v_storage_key from verification_submissions where id = p_submission_id;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'TW404';
  end if;
  insert into document_access_log (submission_id, admin_id) values (p_submission_id, p_admin_id);
  return v_storage_key;
end $$;

-- ----- Account links ---------------------------------------------------------

-- A link works exactly once, even if opened twice at the same moment.
create function verify_email(p_token_hash text)
returns bigint
language plpgsql as $$
declare
  v_user_id bigint;
begin
  update auth_tokens set used_at = now()
   where token_hash = p_token_hash and purpose = 'email_verification'
     and used_at is null and expires_at > now()
  returning user_id into v_user_id;
  if not found then
    raise exception 'INVALID_OR_EXPIRED_TOKEN' using errcode = 'TW400';
  end if;
  update users set email_verified_at = coalesce(email_verified_at, now()) where id = v_user_id;
  return v_user_id;
end $$;

-- New password + burn other reset links + sign out every device.
create function reset_password(p_token_hash text, p_new_password_hash text)
returns bigint
language plpgsql as $$
declare
  v_user_id bigint;
begin
  update auth_tokens set used_at = now()
   where token_hash = p_token_hash and purpose = 'password_reset'
     and used_at is null and expires_at > now()
  returning user_id into v_user_id;
  if not found then
    raise exception 'INVALID_OR_EXPIRED_TOKEN' using errcode = 'TW400';
  end if;

  update users set password_hash = p_new_password_hash where id = v_user_id;
  update auth_tokens set used_at = now()
   where user_id = v_user_id and purpose = 'password_reset' and used_at is null;
  update refresh_tokens set revoked_at = now()
   where user_id = v_user_id and revoked_at is null;
  return v_user_id;
end $$;

-- Confirmation link sent to the NEW address (PUT /auth/me/email).
create function confirm_email_change(p_token_hash text)
returns bigint
language plpgsql as $$
declare
  v_user_id   bigint;
  v_new_email text;
begin
  update auth_tokens set used_at = now()
   where token_hash = p_token_hash and purpose = 'email_change'
     and used_at is null and expires_at > now()
  returning user_id, new_email into v_user_id, v_new_email;
  if not found then
    raise exception 'INVALID_OR_EXPIRED_TOKEN' using errcode = 'TW400';
  end if;
  begin
    update users set email = v_new_email, email_verified_at = now()
     where id = v_user_id and auth_provider = 'email';
    if not found then
      raise exception 'GOOGLE_ACCOUNT' using errcode = 'TW409';
    end if;
  exception when unique_violation then
    raise exception 'EMAIL_TAKEN' using errcode = 'TW409';
  end;
  return v_user_id;
end $$;

-- ----- Sessions --------------------------------------------------------------

-- POST /sessions/:id/join (public sessions).
create function join_session(p_session_id bigint, p_user_id bigint)
returns void
language plpgsql as $$
declare
  v_visibility session_visibility;
begin
  select visibility into v_visibility from study_sessions where id = p_session_id;
  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'TW404';
  end if;
  if v_visibility = 'private' then
    raise exception 'SESSION_IS_PRIVATE' using errcode = 'TW403';
  end if;
  begin
    insert into session_members (session_id, user_id) values (p_session_id, p_user_id);  -- seats checked by trigger
  exception when unique_violation then
    raise exception 'ALREADY_JOINED' using errcode = 'TW409';
  end;
end $$;

-- POST /sessions/:id/leave (idempotent).
create function leave_session(p_session_id bigint, p_user_id bigint)
returns void
language sql as $$
  delete from session_members where session_id = p_session_id and user_id = p_user_id;
$$;

-- POST /sessions/:id/join-requests (private sessions). Returns the request id.
create function request_to_join(p_session_id bigint, p_user_id bigint, p_message text default null)
returns bigint
language plpgsql as $$
declare
  v_session    study_sessions%rowtype;
  v_request_id bigint;
begin
  perform assert_active_member(p_user_id);
  select * into v_session from study_sessions where id = p_session_id;
  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'TW404';
  end if;
  if v_session.visibility = 'public' then
    raise exception 'SESSION_IS_PUBLIC' using errcode = 'TW400';
  end if;
  if v_session.status <> 'approved' or v_session.ends_at <= now() then
    raise exception 'SESSION_NOT_OPEN' using errcode = 'TW409';
  end if;
  if v_session.host_id = p_user_id then
    raise exception 'HOST_CANNOT_JOIN' using errcode = 'TW400';
  end if;
  if exists (select 1 from session_members where session_id = p_session_id and user_id = p_user_id) then
    raise exception 'ALREADY_JOINED' using errcode = 'TW409';
  end if;

  begin
    insert into join_requests (session_id, user_id, message)
    values (p_session_id, p_user_id, p_message)
    returning id into v_request_id;
  exception when unique_violation then
    raise exception 'REQUEST_ALREADY_PENDING' using errcode = 'TW409';
  end;

  insert into notifications (recipient_id, type, actor_id, session_id, join_request_id)
  values (v_session.host_id, 'join_request_received', p_user_id, p_session_id, v_request_id);
  return v_request_id;
end $$;

-- DELETE /sessions/:id/join-requests (the student cancels).
create function cancel_join_request(p_session_id bigint, p_user_id bigint)
returns void
language plpgsql as $$
begin
  update join_requests set status = 'cancelled'
   where session_id = p_session_id and user_id = p_user_id and status = 'pending';
  if not found then
    raise exception 'JOIN_REQUEST_NOT_PENDING' using errcode = 'TW409';
  end if;
end $$;

-- POST /join-requests/:id/approve: request -> accepted, student -> member,
-- notification. All or nothing; if the session is full nothing changes.
create function accept_join_request(p_request_id bigint, p_host_id bigint)
returns void
language plpgsql as $$
declare
  v_session_id bigint;
  v_host_id    bigint;
  v_user_id    bigint;
begin
  select session_id into v_session_id from join_requests where id = p_request_id;
  if not found then
    raise exception 'JOIN_REQUEST_NOT_FOUND' using errcode = 'TW404';
  end if;

  -- Lock order: session first (same as the member trigger) => no deadlock.
  select host_id into v_host_id from study_sessions where id = v_session_id for no key update;
  if v_host_id <> p_host_id then
    raise exception 'NOT_SESSION_HOST' using errcode = 'TW403';
  end if;

  update join_requests set status = 'accepted'
   where id = p_request_id and status = 'pending'
  returning user_id into v_user_id;
  if not found then
    raise exception 'JOIN_REQUEST_NOT_PENDING' using errcode = 'TW409';
  end if;

  insert into session_members (session_id, user_id) values (v_session_id, v_user_id);  -- seats checked by trigger

  update notifications set read_at = now()
   where join_request_id = p_request_id and recipient_id = p_host_id and read_at is null;
  insert into notifications (recipient_id, type, actor_id, session_id, join_request_id)
  values (v_user_id, 'join_request_accepted', p_host_id, v_session_id, p_request_id);
end $$;

-- POST /join-requests/:id/decline
create function reject_join_request(p_request_id bigint, p_host_id bigint)
returns void
language plpgsql as $$
declare
  v_session_id bigint;
  v_user_id    bigint;
begin
  update join_requests jr set status = 'rejected'
    from study_sessions s
   where jr.id = p_request_id and s.id = jr.session_id
     and s.host_id = p_host_id and jr.status = 'pending'
  returning jr.session_id, jr.user_id into v_session_id, v_user_id;
  if not found then
    raise exception 'JOIN_REQUEST_NOT_PENDING' using errcode = 'TW409';
  end if;

  update notifications set read_at = now()
   where join_request_id = p_request_id and recipient_id = p_host_id and read_at is null;
  insert into notifications (recipient_id, type, actor_id, session_id, join_request_id)
  values (v_user_id, 'join_request_rejected', p_host_id, v_session_id, p_request_id);
end $$;

-- Admin approves or rejects a pending (scheduled) session.
create function review_session(p_session_id bigint, p_admin_id bigint, p_approve boolean, p_reason text default null)
returns void
language plpgsql as $$
declare
  v_host_id bigint;
begin
  perform assert_admin(p_admin_id);
  update study_sessions
     set status           = case when p_approve then 'approved' else 'rejected' end::session_status,
         reviewed_by      = p_admin_id,
         reviewed_at      = now(),
         rejection_reason = case when p_approve then null else p_reason end
   where id = p_session_id and status = 'pending'
  returning host_id into v_host_id;
  if not found then
    raise exception 'ALREADY_REVIEWED' using errcode = 'TW409';
  end if;

  insert into notifications (recipient_id, type, actor_id, session_id)
  values (v_host_id,
          case when p_approve then 'session_approved' else 'session_rejected' end::notification_type,
          p_admin_id, p_session_id);
end $$;

-- Host cancels: cancel it, cancel pending requests, notify participants.
create function cancel_session(p_session_id bigint, p_host_id bigint)
returns void
language plpgsql as $$
begin
  update study_sessions set status = 'cancelled'
   where id = p_session_id and host_id = p_host_id and status in ('pending', 'approved');
  if not found then
    raise exception 'SESSION_NOT_CANCELLABLE' using errcode = 'TW409';
  end if;

  update join_requests set status = 'cancelled'
   where session_id = p_session_id and status = 'pending';

  insert into notifications (recipient_id, type, actor_id, session_id)
  select m.user_id, 'session_cancelled', p_host_id, p_session_id
    from session_members m
   where m.session_id = p_session_id;
end $$;

-- Cron (every few minutes): close sessions that have ended.
create function complete_finished_sessions()
returns integer
language sql as $$
  with done as (
    update study_sessions set status = 'completed'
     where status = 'approved' and ends_at < now()
    returning 1
  )
  select count(*)::integer from done;
$$;

-- ----- Friends & ratings -----------------------------------------------------

-- POST /students/:id/friend-requests. Applies the addressee's privacy
-- setting; if they already asked me, accept instead.
create function send_connection_request(p_from_id bigint, p_to_id bigint)
returns bigint
language plpgsql as $$
declare
  v_conn   connections%rowtype;
  v_policy friend_request_policy;
begin
  perform assert_active_member(p_from_id);
  if p_from_id = p_to_id then
    raise exception 'CANNOT_CONNECT_TO_SELF' using errcode = 'TW400';
  end if;

  select friend_requests into v_policy from user_settings where user_id = p_to_id;
  if v_policy = 'nobody'
     or (v_policy = 'sameMajor' and not exists (
           select 1 from user_profiles a join user_profiles b on a.department_id = b.department_id
            where a.user_id = p_from_id and b.user_id = p_to_id)) then
    raise exception 'FRIEND_REQUESTS_NOT_ALLOWED' using errcode = 'TW403';
  end if;

  insert into connections (requester_id, addressee_id) values (p_from_id, p_to_id)
  on conflict ((least(requester_id, addressee_id)), (greatest(requester_id, addressee_id))) do nothing
  returning * into v_conn;

  if found then
    insert into notifications (recipient_id, type, actor_id, connection_id)
    values (p_to_id, 'connection_request_received', p_from_id, v_conn.id);
    return v_conn.id;
  end if;

  -- A row for this pair already exists: lock it and decide.
  select * into v_conn from connections
   where least(requester_id, addressee_id) = least(p_from_id, p_to_id)
     and greatest(requester_id, addressee_id) = greatest(p_from_id, p_to_id)
  for update;

  if v_conn.status = 'pending' and v_conn.addressee_id = p_from_id then
    update connections set status = 'accepted' where id = v_conn.id;
    insert into notifications (recipient_id, type, actor_id, connection_id)
    values (v_conn.requester_id, 'connection_request_accepted', p_from_id, v_conn.id);
    return v_conn.id;
  end if;

  raise exception 'CONNECTION_ALREADY_EXISTS' using errcode = 'TW409';
end $$;

create function respond_connection_request(p_connection_id bigint, p_user_id bigint, p_accept boolean)
returns void
language plpgsql as $$
declare
  v_requester_id bigint;
begin
  update connections
     set status = case when p_accept then 'accepted' else 'declined' end::connection_status
   where id = p_connection_id and addressee_id = p_user_id and status = 'pending'
  returning requester_id into v_requester_id;
  if not found then
    raise exception 'CONNECTION_NOT_PENDING' using errcode = 'TW409';
  end if;

  if p_accept then
    insert into notifications (recipient_id, type, actor_id, connection_id)
    values (v_requester_id, 'connection_request_accepted', p_user_id, p_connection_id);
  end if;
end $$;

-- PUT /students/:id/rating { value } -> { rating, ratingCount }
create function rate_student(p_rater_id bigint, p_rated_id bigint, p_value integer, p_comment text default null)
returns table (rating numeric, rating_count bigint)
language plpgsql as $$
declare
  v_is_new boolean;
begin
  insert into student_ratings (rater_id, rated_id, value, comment)
  values (p_rater_id, p_rated_id, p_value, p_comment)
  on conflict (rater_id, rated_id) do update set value = excluded.value, comment = excluded.comment
  returning (xmax = 0) into v_is_new;      -- true when inserted, false when updated

  if v_is_new then
    insert into notifications (recipient_id, type, actor_id) values (p_rated_id, 'rating_received', p_rater_id);
  end if;

  return query
    select round(avg(value), 1), count(*) from student_ratings where rated_id = p_rated_id;
end $$;

-- ----- Study With Me (docs/study-with-me.md) ---------------------------------

-- POST /study-rooms/:id/join. Idempotent; closes a sitting in another room
-- first; one open sitting per student platform-wide. Returns the sitting id.
create function join_study_room(p_room_id bigint, p_user_id bigint)
returns bigint
language plpgsql as $$
declare
  v_sitting_id bigint;
begin
  perform assert_active_member(p_user_id);
  -- Serialize this student's own join/leave calls (two tabs, double click).
  perform 1 from users where id = p_user_id for no key update;

  if not exists (select 1 from study_rooms where id = p_room_id and archived_at is null) then
    raise exception 'ROOM_NOT_FOUND' using errcode = 'TW404';
  end if;

  -- 1. expire this student's stale sitting at its last heartbeat (rule 4)
  update study_sittings set left_at = last_heartbeat_at, end_reason = 'timeout'
   where student_id = p_user_id and left_at is null
     and last_heartbeat_at < now() - interval '90 seconds';
  -- 2. close an open sitting in another room
  update study_sittings set left_at = now(), end_reason = 'switched'
   where student_id = p_user_id and left_at is null and room_id <> p_room_id;
  -- 3. already here? keep the same sitting (refresh / reconnect)
  update study_sittings set last_heartbeat_at = now()
   where student_id = p_user_id and left_at is null and room_id = p_room_id
  returning id into v_sitting_id;
  if found then
    return v_sitting_id;
  end if;
  -- 4. otherwise open one here (the partial unique index is the final guard)
  insert into study_sittings (room_id, student_id) values (p_room_id, p_user_id)
  returning id into v_sitting_id;
  return v_sitting_id;
end $$;

-- POST /study-rooms/:id/leave (idempotent).
create function leave_study_room(p_room_id bigint, p_user_id bigint)
returns void
language plpgsql as $$
begin
  perform 1 from users where id = p_user_id for no key update;
  -- Stale => ended at its last heartbeat; fresh => ended now.
  update study_sittings
     set left_at    = case when last_heartbeat_at < now() - interval '90 seconds' then last_heartbeat_at else now() end,
         end_reason = case when last_heartbeat_at < now() - interval '90 seconds' then 'timeout' else 'left' end::sitting_end_reason
   where student_id = p_user_id and room_id = p_room_id and left_at is null;
  if not exists (select 1 from study_rooms where id = p_room_id) then
    raise exception 'ROOM_NOT_FOUND' using errcode = 'TW404';
  end if;
end $$;

-- POST /study-rooms/:id/heartbeat. A late heartbeat can never revive an
-- expired sitting: the WHERE clause requires the last one within 90 s.
create function heartbeat_study_room(p_room_id bigint, p_user_id bigint)
returns void
language plpgsql as $$
begin
  update study_sittings set last_heartbeat_at = now()
   where student_id = p_user_id and room_id = p_room_id and left_at is null
     and last_heartbeat_at >= now() - interval '90 seconds';
  if not found then
    raise exception 'NOT_IN_ROOM' using errcode = 'TW409';
  end if;
end $$;

-- Cron every 30 s: write the timeouts the view already shows.
create function expire_stale_sittings()
returns integer
language sql as $$
  with done as (
    update study_sittings set left_at = last_heartbeat_at, end_reason = 'timeout'
     where left_at is null and last_heartbeat_at < now() - interval '90 seconds'
    returning 1
  )
  select count(*)::integer from done;
$$;

-- Cron hourly: archive rooms nobody has studied in for 24 h.
create function archive_idle_study_rooms()
returns integer
language sql as $$
  with done as (
    update study_rooms r set archived_at = now()
     where r.archived_at is null
       and r.created_at < now() - interval '24 hours'
       and not exists (select 1 from study_sittings_effective s
                        where s.room_id = r.id
                          and (s.is_open or s.left_at > now() - interval '24 hours'))
    returning 1
  )
  select count(*)::integer from done;
$$;

-- Seconds studied per calendar day in Africa/Algiers. A sitting that crosses
-- midnight is split between the two days; open sittings count up to now().
-- Feeds todaySeconds, weekSeconds, last7, bestDaySeconds, streakDays.
create function study_daily_seconds(p_user_id bigint, p_from date, p_to date)
returns table (day date, seconds bigint)
language sql stable as $$
  select d::date,
         coalesce(sum(greatest(0, extract(epoch from
                    least(coalesce(s.left_at, now()), (d + interval '1 day') at time zone 'Africa/Algiers')
                  - greatest(s.joined_at, d at time zone 'Africa/Algiers'))))
                  filter (where s.id is not null), 0)::bigint   -- days without sittings = 0
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
    left join study_sittings_effective s
           on s.student_id = p_user_id
          and s.joined_at < (d + interval '1 day') at time zone 'Africa/Algiers'
          and coalesce(s.left_at, now()) > d at time zone 'Africa/Algiers'
   group by d
   order by d;
$$;

-- ----- Account ---------------------------------------------------------------

-- POST /students/me/deactivate: hidden and signed out until next sign-in.
create function deactivate_account(p_user_id bigint)
returns void
language plpgsql as $$
begin
  update users set status = 'deactivated' where id = p_user_id and status = 'active' and deleted_at is null;
  if not found then
    raise exception 'ACCOUNT_NOT_ACTIVE' using errcode = 'TW409';
  end if;
  update refresh_tokens set revoked_at = now() where user_id = p_user_id and revoked_at is null;
  perform expire_stale_sittings();
  update study_sittings set left_at = now(), end_reason = 'left' where student_id = p_user_id and left_at is null;
end $$;

-- DELETE /students/me: cancel hosted sessions (participants are notified),
-- leave everything, sign out, erase personal data. The users row stays,
-- anonymised, so other students' history (ratings, chat) stays consistent.
-- Returns the storage keys (avatar, ID documents) the API must delete from
-- file storage after the transaction commits.
create function delete_account(p_user_id bigint)
returns setof text
language plpgsql as $$
declare
  v_session_id bigint;
begin
  perform 1 from users where id = p_user_id and deleted_at is null for update;
  if not found then
    raise exception 'USER_NOT_FOUND' using errcode = 'TW404';
  end if;

  for v_session_id in
    select id from study_sessions where host_id = p_user_id and status in ('pending', 'approved') and ends_at > now()
  loop
    perform cancel_session(v_session_id, p_user_id);
  end loop;

  delete from session_members where user_id = p_user_id;
  update join_requests set status = 'cancelled' where user_id = p_user_id and status = 'pending';
  update study_sittings
     set left_at    = case when last_heartbeat_at < now() - interval '90 seconds' then last_heartbeat_at else now() end,
         end_reason = case when last_heartbeat_at < now() - interval '90 seconds' then 'timeout' else 'left' end::sitting_end_reason
   where student_id = p_user_id and left_at is null;
  update refresh_tokens set revoked_at = now() where user_id = p_user_id and revoked_at is null;
  delete from auth_tokens where user_id = p_user_id;
  delete from connections where requester_id = p_user_id or addressee_id = p_user_id;

  return query select avatar_key from user_profiles where user_id = p_user_id and avatar_key is not null;
  return query delete from verification_submissions where user_id = p_user_id returning storage_key;

  delete from user_profiles where user_id = p_user_id;
  delete from user_settings where user_id = p_user_id;
  delete from user_strong_modules where user_id = p_user_id;
  delete from user_favorite_modules where user_id = p_user_id;
  delete from user_learning_goals where user_id = p_user_id;
  delete from user_study_times where user_id = p_user_id;

  update users
     set deleted_at    = now(),
         status        = 'deactivated',
         email         = 'deleted-' || public_id || '@deleted.invalid',
         full_name     = 'Deleted user',
         matricule     = null,
         password_hash = null,
         google_sub    = null
   where id = p_user_id;
end $$;

commit;
