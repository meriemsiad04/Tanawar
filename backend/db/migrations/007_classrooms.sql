
begin;

set local search_path = tanawar, public;

-- 1. Classrooms
create table if not exists classrooms (
  id bigint generated always as identity primary key,
  public_id uuid not null default gen_random_uuid(),

  host_id bigint not null
    references users (id) on delete cascade,

  -- Snapshot du domaine d'études et du niveau de l'hôte
  department_id bigint not null
    references departments (id) on delete restrict,

  module_id bigint not null
    references modules (id) on delete restrict,

  level study_level not null,

  title text not null,
  description text,

  meeting_url text not null,

  starts_at timestamptz not null,
  ends_at timestamptz not null,

  cancelled_at timestamptz,
  created_at timestamptz not null default now(),

  constraint classrooms_public_id_uk unique (public_id),

  constraint classrooms_title_length_ck
    check (char_length(btrim(title)) between 3 and 100),

  constraint classrooms_description_length_ck
    check (description is null or char_length(description) <= 500),

  constraint classrooms_meeting_url_ck
    check (meeting_url ~ '^https://'),

  constraint classrooms_duration_ck
    check (
      ends_at > starts_at
      and ends_at - starts_at >= interval '15 minutes'
      and ends_at - starts_at <= interval '480 minutes'
    ),

  -- Le module doit appartenir au domaine et au niveau enregistrés
  constraint classrooms_department_module_fk
    foreign key (department_id, module_id, level)
    references department_modules (department_id, module_id, level)
    on delete restrict
);

create index if not exists classrooms_department_schedule_idx
  on classrooms (department_id, starts_at);

create index if not exists classrooms_host_idx
  on classrooms (host_id);


-- 2. Students who joined a classroom
create table if not exists classroom_members (
  classroom_id bigint not null
    references classrooms (id) on delete cascade,

  user_id bigint not null
    references users (id) on delete cascade,

  joined_at timestamptz not null default now(),

  primary key (classroom_id, user_id)
);

create index if not exists classroom_members_user_idx
  on classroom_members (user_id);


-- 3. Classroom resources (separate from Session resources)
create table if not exists classroom_resources (
  id bigint generated always as identity primary key,
  public_id uuid not null default gen_random_uuid(),

  classroom_id bigint not null
    references classrooms (id) on delete cascade,

  uploader_id bigint not null
    references users (id) on delete cascade,

  kind resource_kind not null,

  title text not null,
  description text,

  storage_key text,
  mime_type text,
  size_bytes bigint,

  url text,

  created_at timestamptz not null default now(),

  constraint classroom_resources_public_id_uk
    unique (public_id),

  constraint classroom_resources_title_length_ck
    check (char_length(btrim(title)) between 1 and 150),

  constraint classroom_resources_kind_ck
    check (
      (
        kind::text = 'file'
        and storage_key is not null
        and mime_type is not null
        and size_bytes is not null
        and size_bytes between 1 and 10485760
        and url is null
      )
      or
      (
        kind::text = 'link'
        and url is not null
        and url ~ '^https?://'
        and storage_key is null
        and mime_type is null
        and size_bytes is null
      )
    )
);

create index if not exists classroom_resources_classroom_idx
  on classroom_resources (classroom_id, created_at);


-- API permissions
grant select, insert, update, delete
  on classrooms, classroom_members, classroom_resources
  to tanawar_app;

grant usage, select
  on sequence classrooms_id_seq, classroom_resources_id_seq
  to tanawar_app;

commit;
