-- =============================================================================
-- 002_functions.sql — triggers (rules the DB enforces on every write) and
-- functions for multi-step operations that must be atomic. Run as tanawar_owner.
--
-- CONCURRENCY STRATEGY
--  1. Constraints first. UNIQUE / EXCLUDE / CHECK are race-proof by design:
--     two concurrent transactions can never both succeed against them.
--  2. Conditional updates: "update ... where id = $1 and status = 'pending'".
--     Only one of two concurrent requests matches; the other updates 0 rows.
--  3. Row locks for "check then write" rules (session capacity): lock the
--     parent row with FOR NO KEY UPDATE, then count, then insert. Concurrent
--     transactions on the same session wait in line; other sessions are
--     not blocked.
--  4. Lock order is always: study_sessions row -> join_requests / members.
--     Same order everywhere = no deadlocks.
--  5. Each function runs in ONE transaction: if any step fails, everything
--     is rolled back (atomicity), including the notification it creates.
--  6. Optimistic locking (version column) for edit forms: a stale form
--     cannot silently overwrite somebody else's newer change.
--
-- ERROR CODES raised by this file (err.code in node-postgres):
--   TW400 invalid input   TW403 forbidden   TW404 not found   TW409 conflict
--   err.message is a stable key the API can translate (e.g. 'session_full').
-- Constraint violations keep the standard codes (23505 unique, 23514 check,
-- 23P01 exclusion) and err.constraint gives the constraint name.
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

-- Optimistic locking: the version always increases by exactly one, whatever
-- the API sends. The API updates with "... where id = $1 and version = $2";
-- 0 rows updated => someone else saved first => answer 409.
create function bump_version() returns trigger
language plpgsql as $$
begin
  new.version := old.version + 1;
  return new;
end $$;

create trigger faculties_updated_at      before update on faculties      for each row execute function set_updated_at();
create trigger departments_updated_at    before update on departments    for each row execute function set_updated_at();
create trigger users_updated_at          before update on users          for each row execute function set_updated_at();
create trigger user_profiles_updated_at  before update on user_profiles  for each row execute function set_updated_at();
create trigger user_settings_updated_at  before update on user_settings  for each row execute function set_updated_at();
create trigger modules_updated_at        before update on modules        for each row execute function set_updated_at();
create trigger study_sessions_updated_at before update on study_sessions for each row execute function set_updated_at();
create trigger resources_updated_at      before update on resources      for each row execute function set_updated_at();
create trigger platform_settings_updated_at before update on platform_settings for each row execute function set_updated_at();

create trigger user_profiles_version  before update on user_profiles  for each row execute function bump_version();
create trigger study_sessions_version before update on study_sessions for each row execute function bump_version();
create trigger resources_version      before update on resources      for each row execute function bump_version();

-- -----------------------------------------------------------------------------
-- study_sessions rules
-- -----------------------------------------------------------------------------
create function study_sessions_before_insert() returns trigger
language plpgsql as $$
declare
  v_settings platform_settings%rowtype;
begin
  select * into v_settings from platform_settings;

  if new.starts_at <= now() then
    raise exception 'session_must_start_in_future' using errcode = 'TW400';
  end if;
  if new.capacity > v_settings.max_session_capacity then
    raise exception 'session_capacity_too_large' using errcode = 'TW400';
  end if;

  -- The API cannot choose the initial status: it comes from the settings.
  new.status := case when v_settings.require_session_approval then 'pending' else 'approved' end::session_status;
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
    raise exception 'session_is_closed' using errcode = 'TW409';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'pending'  and new.status in ('approved', 'rejected', 'cancelled'))
    or (old.status = 'approved' and new.status in ('cancelled', 'completed'))
  ) then
    raise exception 'invalid_session_status_change' using errcode = 'TW409';
  end if;

  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.cancelled_at := now();
  end if;

  -- The row being updated is already locked by this UPDATE, so no member can
  -- be added concurrently (the member trigger locks the same row).
  if new.capacity < old.capacity then
    select count(*) into v_members from session_members where session_id = new.id;
    if new.capacity < v_members then
      raise exception 'capacity_below_member_count' using errcode = 'TW409';
    end if;
  end if;
  return new;
end $$;

create trigger study_sessions_insert_rules before insert on study_sessions for each row execute function study_sessions_before_insert();
create trigger study_sessions_update_rules before update on study_sessions for each row execute function study_sessions_before_update();

-- -----------------------------------------------------------------------------
-- session_members: capacity can NEVER be exceeded, whatever code path inserts.
-- -----------------------------------------------------------------------------
create function session_members_before_insert() returns trigger
language plpgsql as $$
declare
  v_session study_sessions%rowtype;
  v_members integer;
begin
  -- REPEATABLE READ would count members from an old snapshot and could let
  -- the session overflow. READ COMMITTED (the default) and SERIALIZABLE are safe.
  if current_setting('transaction_isolation') = 'repeatable read' then
    raise exception 'use read committed or serializable isolation' using errcode = 'TW400';
  end if;

  -- Concurrent joins on the SAME session queue here, one at a time.
  -- FOR NO KEY UPDATE does not block inserts that only reference the session
  -- (chat messages, join requests), so the rest of the app stays fast.
  select * into v_session from study_sessions where id = new.session_id for no key update;

  if v_session.status <> 'approved' or v_session.ends_at <= now() then
    raise exception 'session_not_open' using errcode = 'TW409';
  end if;
  if v_session.host_id = new.user_id then
    raise exception 'host_cannot_join' using errcode = 'TW400';
  end if;

  -- New statement => fresh snapshot => sees members committed by whoever held
  -- the lock before us.
  select count(*) into v_members from session_members where session_id = new.session_id;
  if v_members >= v_session.capacity then
    raise exception 'session_full' using errcode = 'TW409';
  end if;
  return new;
end $$;

create trigger session_members_capacity before insert on session_members for each row execute function session_members_before_insert();

-- -----------------------------------------------------------------------------
-- State machines for join requests, connections and resources
-- -----------------------------------------------------------------------------
create function join_requests_before_update() returns trigger
language plpgsql as $$
begin
  if new.session_id <> old.session_id or new.user_id <> old.user_id then
    raise exception 'join_request_is_immutable' using errcode = 'TW400';
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'pending' then
      raise exception 'join_request_not_pending' using errcode = 'TW409';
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
    raise exception 'connection_is_immutable' using errcode = 'TW400';
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'pending' then
      raise exception 'connection_not_pending' using errcode = 'TW409';
    end if;
    new.responded_at := now();
  end if;
  return new;
end $$;
create trigger connections_update_rules before update on connections for each row execute function connections_before_update();

create function resources_before_insert() returns trigger
language plpgsql as $$
declare
  v_settings platform_settings%rowtype;
begin
  select * into v_settings from platform_settings;
  if new.kind = 'file' and new.size_bytes > v_settings.max_upload_size_mb::bigint * 1024 * 1024 then
    raise exception 'file_too_large' using errcode = 'TW400';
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
    raise exception 'invalid_resource_status_change' using errcode = 'TW409';
  end if;
  return new;
end $$;
create trigger resources_insert_rules before insert on resources for each row execute function resources_before_insert();
create trigger resources_update_rules before update on resources for each row execute function resources_before_update();

-- =============================================================================
-- Atomic operations called by the API:  select request_to_join($1, $2, $3)
-- Every function receives the id of the logged-in user and checks permissions
-- itself (defence in depth: even if a route forgets a check, the DB does not).
-- =============================================================================

-- Student asks to join a session. Returns the join request id.
create function request_to_join(p_session_id bigint, p_user_id bigint, p_message text default null)
returns bigint
language plpgsql as $$
declare
  v_session    study_sessions%rowtype;
  v_request_id bigint;
begin
  select * into v_session from study_sessions where id = p_session_id;
  if not found then
    raise exception 'session_not_found' using errcode = 'TW404';
  end if;
  if v_session.status <> 'approved' or v_session.ends_at <= now() then
    raise exception 'session_not_open' using errcode = 'TW409';
  end if;
  if v_session.host_id = p_user_id then
    raise exception 'host_cannot_join' using errcode = 'TW400';
  end if;
  if exists (select 1 from session_members where session_id = p_session_id and user_id = p_user_id) then
    raise exception 'already_member' using errcode = 'TW409';
  end if;

  begin
    insert into join_requests (session_id, user_id, message)
    values (p_session_id, p_user_id, p_message)
    returning id into v_request_id;
  exception when unique_violation then
    -- Double click / two tabs: the partial unique index let only one through.
    raise exception 'join_request_already_pending' using errcode = 'TW409';
  end;

  insert into notifications (recipient_id, type, actor_id, session_id, join_request_id)
  values (v_session.host_id, 'join_request_received', p_user_id, p_session_id, v_request_id);

  return v_request_id;
end $$;

-- Host accepts a request: request -> accepted, student -> member, notification.
-- All or nothing. If the session is full, nothing changes.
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
    raise exception 'join_request_not_found' using errcode = 'TW404';
  end if;

  -- Lock order: session first (same as the member trigger) => no deadlock.
  select host_id into v_host_id from study_sessions where id = v_session_id for no key update;
  if v_host_id <> p_host_id then
    raise exception 'not_session_host' using errcode = 'TW403';
  end if;

  update join_requests set status = 'accepted'
   where id = p_request_id and status = 'pending'
  returning user_id into v_user_id;
  if not found then
    raise exception 'join_request_not_pending' using errcode = 'TW409';
  end if;

  insert into session_members (session_id, user_id) values (v_session_id, v_user_id);  -- capacity checked by trigger

  insert into notifications (recipient_id, type, actor_id, session_id, join_request_id)
  values (v_user_id, 'join_request_accepted', p_host_id, v_session_id, p_request_id);
end $$;

create function reject_join_request(p_request_id bigint, p_host_id bigint)
returns void
language plpgsql as $$
declare
  v_session_id bigint;
  v_user_id    bigint;
begin
  update join_requests jr set status = 'rejected'
    from study_sessions s
   where jr.id = p_request_id
     and s.id = jr.session_id
     and s.host_id = p_host_id
     and jr.status = 'pending'
  returning jr.session_id, jr.user_id into v_session_id, v_user_id;
  if not found then
    raise exception 'join_request_not_pending' using errcode = 'TW409';
  end if;

  insert into notifications (recipient_id, type, actor_id, session_id, join_request_id)
  values (v_user_id, 'join_request_rejected', p_host_id, v_session_id, p_request_id);
end $$;

-- Admin approves or rejects a pending session.
create function review_session(p_session_id bigint, p_admin_id bigint, p_approve boolean, p_reason text default null)
returns void
language plpgsql as $$
declare
  v_host_id bigint;
begin
  if not exists (select 1 from users where id = p_admin_id and role = 'admin' and status = 'active') then
    raise exception 'admin_only' using errcode = 'TW403';
  end if;

  -- Two admins clicking at the same time: only the first one matches 'pending'.
  update study_sessions
     set status           = case when p_approve then 'approved' else 'rejected' end::session_status,
         reviewed_by      = p_admin_id,
         reviewed_at      = now(),
         rejection_reason = case when p_approve then null else p_reason end
   where id = p_session_id and status = 'pending'
  returning host_id into v_host_id;
  if not found then
    raise exception 'session_not_pending' using errcode = 'TW409';
  end if;

  insert into notifications (recipient_id, type, actor_id, session_id)
  values (v_host_id,
          case when p_approve then 'session_approved' else 'session_rejected' end::notification_type,
          p_admin_id, p_session_id);
end $$;

-- Host cancels a session: cancel it, cancel pending requests, notify members.
create function cancel_session(p_session_id bigint, p_host_id bigint)
returns void
language plpgsql as $$
begin
  update study_sessions set status = 'cancelled'
   where id = p_session_id and host_id = p_host_id and status in ('pending', 'approved');
  if not found then
    raise exception 'session_not_cancellable' using errcode = 'TW409';
  end if;

  update join_requests set status = 'cancelled'
   where session_id = p_session_id and status = 'pending';

  insert into notifications (recipient_id, type, actor_id, session_id)
  select m.user_id, 'session_cancelled', p_host_id, p_session_id
    from session_members m
   where m.session_id = p_session_id;
end $$;

-- Cron job (e.g. every 10 minutes): close sessions that have ended.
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

-- Connection request. If the other person already sent one to me, accept it.
create function send_connection_request(p_from_id bigint, p_to_id bigint)
returns bigint
language plpgsql as $$
declare
  v_conn connections%rowtype;
begin
  if p_from_id = p_to_id then
    raise exception 'cannot_connect_to_self' using errcode = 'TW400';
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

  raise exception 'connection_already_exists' using errcode = 'TW409';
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
    raise exception 'connection_not_pending' using errcode = 'TW409';
  end if;

  if p_accept then
    insert into notifications (recipient_id, type, actor_id, connection_id)
    values (v_requester_id, 'connection_request_accepted', p_user_id, p_connection_id);
  end if;
end $$;

-- E-mail verification link. A token works exactly once, even if the link is
-- opened twice at the same moment (single conditional UPDATE).
create function verify_email(p_token_hash text)
returns bigint
language plpgsql as $$
declare
  v_user_id bigint;
begin
  update auth_tokens set used_at = now()
   where token_hash = p_token_hash
     and purpose = 'email_verification'
     and used_at is null
     and expires_at > now()
  returning user_id into v_user_id;
  if not found then
    raise exception 'invalid_or_expired_token' using errcode = 'TW400';
  end if;

  update users set email_verified_at = coalesce(email_verified_at, now()) where id = v_user_id;
  return v_user_id;
end $$;

-- Password reset: change the password, burn every other reset link and log
-- out every device — in one transaction.
create function reset_password(p_token_hash text, p_new_password_hash text)
returns bigint
language plpgsql as $$
declare
  v_user_id bigint;
begin
  update auth_tokens set used_at = now()
   where token_hash = p_token_hash
     and purpose = 'password_reset'
     and used_at is null
     and expires_at > now()
  returning user_id into v_user_id;
  if not found then
    raise exception 'invalid_or_expired_token' using errcode = 'TW400';
  end if;

  update users set password_hash = p_new_password_hash where id = v_user_id;
  update auth_tokens set used_at = now()
   where user_id = v_user_id and purpose = 'password_reset' and used_at is null;
  update refresh_tokens set revoked_at = now()
   where user_id = v_user_id and revoked_at is null;
  return v_user_id;
end $$;

commit;
