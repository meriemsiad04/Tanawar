-- =============================================================================
-- 008_spoken_languages.sql: the languages a student speaks (profile form, "Languages you speak", up to 8).
-- Read and saved with the profile (src/students/profile.js). Safe to run more than once. Run as tanawar_owner.
-- =============================================================================
begin;

set local search_path = tanawar, public;

create table if not exists user_spoken_languages (
  user_id  bigint      not null references users (id) on delete cascade,
  position smallint    not null,
  language varchar(40) not null,
  primary key (user_id, position),
  constraint user_spoken_languages_position_ck check (position between 1 and 8),
  constraint user_spoken_languages_language_ck check (length(btrim(language)) between 1 and 40)
);

create unique index if not exists user_spoken_languages_language_uk on user_spoken_languages (user_id, lower(language));

grant select, insert, update, delete on table user_spoken_languages to tanawar_app;

commit;
