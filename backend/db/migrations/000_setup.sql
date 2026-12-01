-- =============================================================================
-- 000_setup.sql — run ONCE per database, as a superuser (e.g. postgres).
--
--   psql -U postgres -d tanawar \
--        -v owner_password='...' -v app_password='...' \
--        -f backend/db/migrations/000_setup.sql
--
-- Creates two roles (least privilege):
--   tanawar_owner : owns the schema, runs migrations (DDL). Never used by the API.
--   tanawar_app   : used by the Node.js API. Can read/write rows, cannot change
--                   the schema, cannot TRUNCATE, cannot DROP. A bug or an SQL
--                   injection in the API therefore cannot destroy the database.
-- =============================================================================

create role tanawar_owner login password :'owner_password';
create role tanawar_app   login password :'app_password';

-- Nobody gets anything "by default".
revoke all on database :"DBNAME" from public;
grant connect on database :"DBNAME" to tanawar_owner, tanawar_app;
revoke create on schema public from public;

-- Extensions need elevated rights, so they are installed here.
create extension if not exists btree_gist;  -- "no overlapping sessions" exclusion constraint

create schema tanawar authorization tanawar_owner;
grant usage on schema tanawar to tanawar_app;

-- Everything tanawar_owner creates later in this schema gets these grants
-- automatically. Specific tables take some privileges back in 001_schema.sql.
alter default privileges for role tanawar_owner in schema tanawar
  grant select, insert, update, delete on tables to tanawar_app;
alter default privileges for role tanawar_owner in schema tanawar
  grant usage, select on sequences to tanawar_app;
alter default privileges for role tanawar_owner
  revoke execute on functions from public;
alter default privileges for role tanawar_owner in schema tanawar
  grant execute on functions to tanawar_app;

-- Safety limits for the API connections: a stuck query or a forgotten open
-- transaction can never hold locks for long and block everybody else.
alter role tanawar_app set search_path = tanawar;
alter role tanawar_app set statement_timeout = '5s';
alter role tanawar_app set lock_timeout = '3s';
alter role tanawar_app set idle_in_transaction_session_timeout = '10s';
alter role tanawar_app set timezone = 'UTC';

alter role tanawar_owner set search_path = tanawar;
alter role tanawar_owner set timezone = 'UTC';
