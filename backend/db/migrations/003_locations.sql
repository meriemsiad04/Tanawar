-- =============================================================================
-- 003_locations.sql — the rooms offered for on-site sessions. Run as tanawar_owner.
-- Same names as LOCATIONS in src/data/sessionOptions.js (the Create Session list):
-- POST /sessions refuses any other name. Safe to run more than once.
-- These are placeholders until UMBB's real room list is entered (keep both lists in step).
-- =============================================================================

begin;

set local search_path = tanawar, public;

insert into locations (name) values
  ('Amphi A'), ('Amphi B'), ('Bloc 2, Salle 7'), ('Bloc 5, Salle 12'), ('Bibliothèque Centrale')
on conflict (name) do nothing;

commit;
