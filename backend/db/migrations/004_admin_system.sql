-- =============================================================================
-- 004_admin_system.sql — the admin "System" area (docs/system-admin.md):
-- operator roles and invitations, the change log, and the platform settings
-- the admin Settings page edits. Run as tanawar_owner, after 001-003.
--
--   operators              one row per admin account: its role
--   operator_invitations   "set your password" invitations not accepted yet
--   admin_activity_log     append-only log of operator actions (operators,
--                          settings, sign-outs, and any future admin action)
--   admin_change_log       VIEW: the log above + the actions other tables
--                          already record (registration reviews, student
--                          sanctions, session reviews). GET /admin/changelog
--                          reads only this view.
--
-- Nothing in 001-003 is edited: this file only adds objects and columns.
-- =============================================================================

begin;

set local search_path = tanawar, public;

create type operator_role   as enum ('super_admin', 'admin', 'moderator');
create type change_category as enum ('students', 'sessions', 'operators', 'settings');

-- -----------------------------------------------------------------------------
-- Operators. users.role = 'admin' says "this is staff"; this table says what
-- they may do. Suspended = users.status 'suspended' (their token is refused at
-- once by requireAuth); removed = users.deleted_at set (name kept for the log).
-- -----------------------------------------------------------------------------
create table operators (
  user_id    bigint primary key references users (id) on delete cascade,
  role       operator_role not null default 'admin',
  invited_by bigint references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint operators_not_self_invited_ck check (invited_by is distinct from user_id)
);
create index operators_invited_by_idx on operators (invited_by) where invited_by is not null;
create index operators_role_idx       on operators (role);

create trigger operators_set_updated_at before update on operators
  for each row execute function set_updated_at();

-- Every admin account always has an operators row, whoever creates it (seed.sql,
-- a script, the invitation flow). The first one becomes super admin, so a fresh
-- database is never locked out of the Operators and Settings pages.
create function sync_operator_row() returns trigger
language plpgsql as $$
begin
  if new.role = 'admin' then
    insert into operators (user_id, role)
    values (new.id, case when exists (
              select 1 from operators o join users u on u.id = o.user_id
               where o.role = 'super_admin' and u.deleted_at is null
                 and u.status not in ('suspended', 'banned'))
            then 'admin' else 'super_admin' end::operator_role)
    on conflict (user_id) do nothing;
  else
    delete from operators where user_id = new.id;
  end if;
  return null;
end $$;

create trigger users_sync_operator after insert or update of role on users
  for each row execute function sync_operator_row();

-- Admins that exist already keep doing everything they could do before.
insert into operators (user_id, role)
select id, 'super_admin' from users where role = 'admin'
on conflict (user_id) do nothing;

-- -----------------------------------------------------------------------------
-- Invitations. The e-mailed link holds a random token; only its SHA-256 hash is
-- stored. Resending replaces the hash, so the previous link stops working.
-- -----------------------------------------------------------------------------
create table operator_invitations (
  id               bigint generated always as identity primary key,
  public_id        uuid not null default gen_random_uuid(),
  email            text not null,
  full_name        text not null,
  role             operator_role not null,
  token_hash       text not null,
  invited_by       bigint references users (id) on delete set null,
  expires_at       timestamptz not null,
  accepted_at      timestamptz,
  accepted_user_id bigint references users (id) on delete set null,
  revoked_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint operator_invitations_public_id_uk  unique (public_id),
  constraint operator_invitations_token_hash_uk unique (token_hash),
  constraint operator_invitations_email_normalized_ck check (email = lower(btrim(email))),
  constraint operator_invitations_email_format_ck     check (email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'),
  constraint operator_invitations_full_name_ck        check (length(btrim(full_name)) between 2 and 80),
  constraint operator_invitations_token_hash_ck       check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint operator_invitations_closed_once_ck      check (accepted_at is null or revoked_at is null),
  constraint operator_invitations_accepted_ck         check (accepted_user_id is null or accepted_at is not null)
);
-- One open invitation per address (race-proof: two admins inviting the same person).
create unique index operator_invitations_open_email_uk on operator_invitations (email)
  where accepted_at is null and revoked_at is null;
create index operator_invitations_invited_by_idx on operator_invitations (invited_by) where invited_by is not null;
create index operator_invitations_accepted_user_idx on operator_invitations (accepted_user_id) where accepted_user_id is not null;

create trigger operator_invitations_set_updated_at before update on operator_invitations
  for each row execute function set_updated_at();

-- -----------------------------------------------------------------------------
-- The activity log: written in the same transaction as each change, never
-- edited. actor_name / target_label are copies taken at that moment, so the log
-- still reads correctly after someone is renamed, removed or deleted.
-- -----------------------------------------------------------------------------
create table admin_activity_log (
  id               bigint generated always as identity primary key,
  at               timestamptz not null default now(),
  actor_id         bigint references users (id) on delete set null,
  actor_name       text not null,
  action           text not null,
  category         change_category not null,
  target_type      text,
  target_public_id uuid,
  target_label     text,
  reason           text,
  changes          jsonb,
  constraint admin_activity_log_action_ck  check (action ~ '^[a-z][a-z_]{1,39}$'),
  constraint admin_activity_log_target_ck  check (target_type in ('student', 'session', 'operator')),
  constraint admin_activity_log_label_ck   check ((target_type is null) = (target_label is null)),
  constraint admin_activity_log_reason_ck  check (reason is null or length(reason) <= 1000),
  constraint admin_activity_log_changes_ck check (changes is null or jsonb_typeof(changes) = 'array')
);
create index admin_activity_log_at_idx       on admin_activity_log (at desc, id desc);
create index admin_activity_log_actor_id_idx on admin_activity_log (actor_id) where actor_id is not null;

-- Append-only, like the other audit tables (see the end of 001_schema.sql).
revoke update, delete on admin_activity_log from tanawar_app;

-- -----------------------------------------------------------------------------
-- The change log the admin reads: everything above in one shape.
-- Ids are prefixed by source so they never collide.
-- -----------------------------------------------------------------------------
create view admin_change_log as
  select 'log-' || l.id as id, l.at, l.actor_id, a.public_id as actor_public_id,
         l.actor_name, l.action, l.category::text as category,
         l.target_type, l.target_public_id, l.target_label, l.reason, l.changes
    from admin_activity_log l
    left join users a on a.id = l.actor_id
  union all
  -- Registration reviews (verification_submissions keeps who decided and when).
  select 'review-' || s.id, s.reviewed_at, s.reviewed_by, a.public_id, coalesce(a.full_name, 'An admin'),
         case s.status when 'approved' then 'verification_approved' else 'verification_rejected' end,
         'students', 'student', u.public_id, u.full_name, s.rejection_reason, null
    from verification_submissions s
    join users u on u.id = s.user_id
    left join users a on a.id = s.reviewed_by
   where s.reviewed_at is not null
  union all
  -- Suspend / ban / reinstate (user_sanctions). A "lift" after a ban is "unbanned".
  select 'sanction-' || x.id, x.created_at, x.issued_by, a.public_id, coalesce(a.full_name, 'An admin'),
         case x.type
           when 'ban' then 'banned'
           when 'suspension' then 'suspended'
           when 'warning' then 'warned'
           else case when x.previous_type = 'ban' then 'unbanned' else 'reinstated' end
         end,
         'students', 'student', u.public_id, u.full_name, x.reason, null
    from (select s.*, lag(s.type) over (partition by s.user_id order by s.created_at, s.id) as previous_type
            from user_sanctions s) x
    join users u on u.id = x.user_id
    left join users a on a.id = x.issued_by
  union all
  -- Session approvals and rejections (a later cancellation by the host is not an admin action).
  select 'session-' || s.id, s.reviewed_at, s.reviewed_by, a.public_id, coalesce(a.full_name, 'An admin'),
         case when s.status = 'rejected' then 'rejected' else 'approved' end,
         'sessions', 'session', s.public_id, s.title,
         case when s.status = 'rejected' then s.rejection_reason end, null
    from study_sessions s
    left join users a on a.id = s.reviewed_by
   where s.reviewed_at is not null and s.reviewed_by is not null;

-- -----------------------------------------------------------------------------
-- Platform settings: the keys of SETTINGS_SECTIONS (src/services/adminSystemService.js)
-- that 001 does not have yet. Defaults = what the platform does today.
-- Existing columns are reused: require_session_approval, require_resource_approval,
-- max_upload_size_mb (resources), max_study_rooms_per_day.
-- -----------------------------------------------------------------------------
alter table platform_settings
  add column registration_open         boolean not null default true,
  add column google_sign_up            boolean not null default true,
  add column accepted_documents        document_type[] not null default '{student_card,enrollment_certificate}',
  add column max_document_mb           integer not null default 5,
  add column max_verification_attempts integer not null default 5,
  add column instant_sessions          boolean not null default true,
  add column max_seats                 integer not null default 200,
  add column max_duration_min          integer not null default 480,
  add column study_rooms_enabled       boolean not null default true,
  add column maintenance_mode          boolean not null default false,
  add column maintenance_message       text not null default '',
  add column support_email             text not null default '',
  add constraint platform_settings_documents_ck   check (cardinality(accepted_documents) between 1 and 2),
  add constraint platform_settings_doc_size_ck    check (max_document_mb between 1 and 20),
  add constraint platform_settings_attempts_ck    check (max_verification_attempts between 1 and 10),
  add constraint platform_settings_seats_ck       check (max_seats between 1 and 200),
  add constraint platform_settings_duration_ck    check (max_duration_min between 15 and 480),
  add constraint platform_settings_message_ck     check (length(maintenance_message) <= 200),
  add constraint platform_settings_maintenance_ck check (not maintenance_mode or length(btrim(maintenance_message)) > 0),
  add constraint platform_settings_support_ck     check (support_email = '' or support_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$');

commit;
