-- =============================================================================
-- Study With Me, admin side (docs/study-with-me-admin.md). Run as tanawar_owner, after 003.
--   psql "postgres://tanawar_owner:...@localhost/tanawar" -f db/migrations/004_study_rooms_admin.sql
--
-- The doc's schema additions, adapted to this database: people are rows of `users` (admins included), ids are
-- bigint and the API only ever shows public_id. There is no `visibility` column: every student room is public,
-- so the API answers visibilityAvailable: false and the UI hides that column.
-- =============================================================================

alter type sitting_end_reason add value if not exists 'removed';        -- a participant removed by an admin
alter type notification_type  add value if not exists 'study_room_closed';
alter type notification_type  add value if not exists 'study_room_removed';

-- ----- A room can be closed by an admin, and reopened ------------------------
alter table study_rooms
  add column closed_at     timestamptz,
  add column closed_by     bigint references users (id) on delete set null,
  add column closed_reason text,
  add column reopened_at   timestamptz,   -- a reopened old room is listed again for 24 h, like a new one
  add constraint study_rooms_closed_ck check (closed_at is not null or (closed_by is null and closed_reason is null));
create index study_rooms_closed_by_idx on study_rooms (closed_by) where closed_by is not null;

-- ----- What happened in a room, as admins see it ------------------------------
-- type: closed, reopened, participant_removed, user_warned, note_added, report_resolved, report_dismissed
create table study_room_events (
  id         bigint generated always as identity primary key,
  room_id    bigint not null references study_rooms (id) on delete cascade,
  type       text not null,
  admin_id   bigint references users (id) on delete set null,
  student_id bigint references users (id) on delete cascade,
  reason     text,
  ended      integer,                      -- closed: how many students were studying
  created_at timestamptz not null default now(),
  constraint study_room_events_type_ck check (type in
    ('closed', 'reopened', 'participant_removed', 'user_warned', 'note_added', 'report_resolved', 'report_dismissed'))
);
create index study_room_events_room_idx    on study_room_events (room_id, created_at desc);
create index study_room_events_admin_idx   on study_room_events (admin_id)   where admin_id is not null;
create index study_room_events_student_idx on study_room_events (student_id) where student_id is not null;

create table study_room_notes (
  id         bigint generated always as identity primary key,
  room_id    bigint not null references study_rooms (id) on delete cascade,
  admin_id   bigint references users (id) on delete set null,
  text       text not null,
  created_at timestamptz not null default now(),
  constraint study_room_notes_text_ck check (char_length(text) between 1 and 1000)
);
create index study_room_notes_room_idx  on study_room_notes (room_id, created_at desc);
create index study_room_notes_admin_idx on study_room_notes (admin_id) where admin_id is not null;

-- ----- Reports on a room (or on one student in it) ----------------------------
create table study_room_reports (
  id                  bigint generated always as identity primary key,
  room_id             bigint not null references study_rooms (id) on delete cascade,
  reporter_id         bigint not null references users (id) on delete cascade,
  reported_student_id bigint references users (id) on delete cascade,   -- null: the room itself
  reason              text not null,
  details             text not null default '',
  status              report_status not null default 'open',
  resolved_by         bigint references users (id) on delete set null,
  resolved_at         timestamptz,
  resolution          text,
  created_at          timestamptz not null default now(),
  constraint study_room_reports_reason_ck  check (char_length(btrim(reason)) between 3 and 100),
  constraint study_room_reports_details_ck check (char_length(details) <= 1000),
  constraint study_room_reports_note_ck    check (resolution is null or char_length(resolution) <= 500),
  constraint study_room_reports_self_ck    check (reported_student_id is distinct from reporter_id),
  constraint study_room_reports_handled_ck check ((status = 'open') = (resolved_at is null))
);
-- One open report per reporter and target: reporting twice changes nothing.
create unique index study_room_reports_open_uk
  on study_room_reports (room_id, reporter_id, coalesce(reported_student_id, 0)) where status = 'open';
create index study_room_reports_room_idx     on study_room_reports (room_id, created_at desc);
create index study_room_reports_open_idx     on study_room_reports (created_at, id) where status = 'open';
create index study_room_reports_reporter_idx on study_room_reports (reporter_id);
create index study_room_reports_reported_idx on study_room_reports (reported_student_id) where reported_student_id is not null;
create index study_room_reports_resolver_idx on study_room_reports (resolved_by) where resolved_by is not null;

-- Notifications reference rows instead of copying text: closed / removed / warned point at the event that holds the reason.
alter table notifications
  add column study_room_event_id bigint references study_room_events (id) on delete cascade;
create index notifications_room_event_idx on notifications (study_room_event_id) where study_room_event_id is not null;

-- Audit trail: written once, never edited. Only the decision on a report may change.
revoke update, delete on study_room_events, study_room_notes from tanawar_app;
revoke delete on study_room_reports from tanawar_app;
revoke update on study_room_reports from tanawar_app;
grant update (status, resolved_by, resolved_at, resolution) on study_room_reports to tanawar_app;

-- ----- Closed rooms cannot be joined; reopened rooms stay listed for 24 h -------
-- Same body as 002, plus: a closed room is "not found". `for share` waits for an admin closing the room right now
-- (close takes `for update`), so nobody can slip in after the close ended every sitting.
create or replace function join_study_room(p_room_id bigint, p_user_id bigint)
returns bigint
language plpgsql as $$
declare
  v_sitting_id bigint;
begin
  perform assert_active_member(p_user_id);
  perform 1 from users where id = p_user_id for no key update;

  perform 1 from study_rooms where id = p_room_id and archived_at is null and closed_at is null for share;
  if not found then
    raise exception 'ROOM_NOT_FOUND' using errcode = 'TW404';
  end if;

  update study_sittings set left_at = last_heartbeat_at, end_reason = 'timeout'
   where student_id = p_user_id and left_at is null
     and last_heartbeat_at < now() - interval '90 seconds';
  update study_sittings set left_at = now(), end_reason = 'switched'
   where student_id = p_user_id and left_at is null and room_id <> p_room_id;
  update study_sittings set last_heartbeat_at = now()
   where student_id = p_user_id and left_at is null and room_id = p_room_id
  returning id into v_sitting_id;
  if found then
    return v_sitting_id;
  end if;
  insert into study_sittings (room_id, student_id) values (p_room_id, p_user_id)
  returning id into v_sitting_id;
  return v_sitting_id;
end $$;

create or replace function archive_idle_study_rooms()
returns integer
language sql as $$
  with done as (
    update study_rooms r set archived_at = now()
     where r.archived_at is null
       and r.closed_at is null
       and r.created_at < now() - interval '24 hours'
       and (r.reopened_at is null or r.reopened_at < now() - interval '24 hours')
       and not exists (select 1 from study_sittings_effective s
                        where s.room_id = r.id
                          and (s.is_open or s.left_at > now() - interval '24 hours'))
    returning 1
  )
  select count(*)::integer from done;
$$;
