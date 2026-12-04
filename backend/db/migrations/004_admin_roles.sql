-- =============================================================================
-- 004_admin_roles.sql — super admins and moderators (docs/system-admin.md). Run once as tanawar_owner.
-- Every admin that already exists becomes a super admin (they keep full access).
-- =============================================================================

begin;

set local search_path = tanawar, public;

create type admin_role as enum ('super_admin', 'moderator');

alter table users
  add column admin_role         admin_role,               -- NULL for students
  add column invitation_pending boolean not null default false,
  add column invited_by         bigint references users (id) on delete set null;

update users set admin_role = 'super_admin' where role = 'admin';

alter table users add constraint users_admin_role_ck check ((role = 'admin') = (admin_role is not null));
create index users_invited_by_idx on users (invited_by) where invited_by is not null;

-- What moderators may do: one set for all of them, chosen by a super admin.
alter table platform_settings
  add column moderator_permissions text[] not null default '{registrations,sessions,content,changelog}',
  add constraint platform_settings_moderator_ck check (
    moderator_permissions <@ array['registrations', 'add_students', 'accounts', 'delete_students', 'sessions', 'content', 'changelog']
  );

grant update (admin_role, invitation_pending, invited_by) on users to tanawar_app;

commit;
