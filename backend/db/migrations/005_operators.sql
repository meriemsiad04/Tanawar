-- =============================================================================
-- Operators (docs/operators.md). Run as tanawar_owner, after 004.
--   psql "postgres://tanawar_owner:...@localhost/tanawar" -f db/migrations/005_operators.sql
--
-- An operator is a `users` row with role 'admin' PLUS one row in `operators`: the operator role, the status
-- (active / invited / suspended) and the individual permissions. An admin without an `operators` row has no access.
-- Safe to run more than once.
-- =============================================================================

begin;
set local search_path = tanawar, public;

do $$ begin create type operator_role as enum ('super_admin', 'admin', 'moderator');
exception when duplicate_object then null; end $$;
do $$ begin create type operator_status as enum ('active', 'invited', 'suspended');
exception when duplicate_object then null; end $$;

create table if not exists operators (
  user_id           bigint primary key references users (id) on delete cascade,
  role              operator_role   not null,
  status            operator_status not null default 'invited',
  -- Granular permission keys (the catalog is src/admin/permissions.js). Ignored for super_admin, who can do everything.
  permissions       text[] not null default '{}',
  invited_by        bigint references users (id) on delete set null,
  invited_at        timestamptz,
  invite_token_hash text,                      -- SHA-256 of the link's token; the link itself is only e-mailed
  invite_expires_at timestamptz,
  activated_at      timestamptz,
  suspended_at      timestamptz,
  suspended_by      bigint references users (id) on delete set null,
  suspended_reason  text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint operators_invite_ck    check ((status = 'invited') = (invite_token_hash is not null)),
  constraint operators_suspended_ck check ((status = 'suspended') = (suspended_at is not null)),
  constraint operators_super_ck     check (role <> 'super_admin' or status = 'active'),
  constraint operators_token_uk     unique (invite_token_hash)
);
-- There is exactly one super admin.
create unique index if not exists operators_one_super_admin_uk on operators (role) where role = 'super_admin';
create index if not exists operators_invited_by_idx   on operators (invited_by)   where invited_by is not null;
create index if not exists operators_suspended_by_idx on operators (suspended_by) where suspended_by is not null;

-- Operators invited by e-mail get a login id like every account (the matricule column), from this sequence.
create sequence if not exists operator_matricule_seq start 100000000100;

-- ----- The super admin cannot be removed, suspended, demoted or edited through the application -------------------
create or replace function operators_protect_super_admin() returns trigger language plpgsql as $$
begin
  if old.role = 'super_admin' and (tg_op = 'DELETE' or new.role <> 'super_admin' or new.status <> 'active') then
    raise exception 'SUPER_ADMIN_PROTECTED' using errcode = 'TW409';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists operators_protect_super on operators;
create trigger operators_protect_super before update or delete on operators
  for each row execute function operators_protect_super_admin();

create or replace function users_protect_super_admin() returns trigger language plpgsql as $$
begin
  if exists (select 1 from operators where user_id = old.id and role = 'super_admin') then
    raise exception 'SUPER_ADMIN_PROTECTED' using errcode = 'TW409';
  end if;
  return new;
end $$;
drop trigger if exists users_protect_super on users;
create trigger users_protect_super before update on users
  for each row
  when ((new.deleted_at is not null and old.deleted_at is null)
        or (new.status in ('suspended', 'banned') and new.status is distinct from old.status)
        or new.role is distinct from old.role)
  execute function users_protect_super_admin();

-- ----- Audit log: who did what to whom, and when. Append-only for the API. ---------------------------------------
create table if not exists admin_audit_log (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  actor_id     bigint references users (id) on delete set null,
  actor_name   text not null,                  -- as it was then: stays readable after the actor is removed
  action       text not null,
  category     text not null,
  target_type  text,
  target_id    text,
  target_label text,
  reason       text,
  changes      jsonb,                          -- [{ field, label, from, to }]
  constraint admin_audit_log_category_ck check (category in ('students', 'sessions', 'operators', 'settings'))
);
create index if not exists admin_audit_log_at_idx    on admin_audit_log (at desc, id desc);
create index if not exists admin_audit_log_actor_idx on admin_audit_log (actor_id) where actor_id is not null;
revoke update, delete on admin_audit_log from tanawar_app;

-- Removing an operator frees their e-mail; the API only needs these (users already allows them).
grant select, insert, update, delete on operators to tanawar_app;
grant select, insert on admin_audit_log to tanawar_app;
grant usage on sequence operator_matricule_seq to tanawar_app;

-- ----- Existing admins: the first one becomes the super admin, the others administrators with every permission ---
insert into operators (user_id, role, status, permissions, activated_at)
select u.id,
       case when u.id = (select min(id) from users where role = 'admin' and deleted_at is null) then 'super_admin' else 'admin' end::operator_role,
       'active',
       case when u.id = (select min(id) from users where role = 'admin' and deleted_at is null) then '{}'
            else array['dashboard.view','analytics.view','notifications.view','registrations.review','students.view','students.manage',
                       'sessions.view','sessions.moderate','resources.download','study.view','study.moderate','reports.handle',
                       'academics.manage','changelog.view'] end,
       now()
  from users u
 where u.role = 'admin' and u.deleted_at is null
on conflict (user_id) do nothing;

commit;
