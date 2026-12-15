-- =============================================================================
-- seed_for_you.sql: DEVELOPMENT test data for "For you" and friend suggestions. Never run in production.
-- Run as tanawar_owner, after the migrations and seed.sql (it copies Sara's demo1234 password hash):
--   psql -h localhost -U tanawar_owner -d tanawar -f backend/db/seed_for_you.sql
-- Rerunnable: it first deletes its own accounts (matricules 2099990000xx); their profiles, modules,
-- friendships and sessions go with them (on delete cascade). To remove everything it created:
--   psql -h localhost -U tanawar_owner -d tanawar -c "delete from tanawar.users where matricule like '2099990000%'"
--
-- Accounts (password demo1234). All four are in Informatique: GET /sessions (and so For you) only lists a student
-- the sessions of hosts from their own major, plus the ones they joined (listVisibleSessions in sessions/sessions.js).
--   209999000001  Amina Test   Informatique   L3  modules BDD, GL                   friend of Bilal
--   209999000002  Bilal Test   Informatique   L3  modules RES                       friend of Amina and Chahra
--   209999000003  Chahra Test  Informatique   M1  modules IA                        friend of Bilal
--   209999000004  Dris Test    Informatique   L2  modules SDD (+ RES as favourite)  no friends
-- Sessions (scheduled, so approved at once while platform_settings.require_session_approval is off):
--   Test 1  host Bilal   BDD L3  public   online   in 1 day,  60 min, 10 seats
--   Test 2  host Chahra  IA  M1  public   on site  in 4 days, 90 min, 1 seat, taken by Dris (full)
--   Test 3  host Dris    RES L3  private  online   in 5 days, 60 min, 5 seats
-- Expected "For you" order (GET /sessions/for-you), Test sessions only:
--   Amina: Test 1 (8), Test 3 (3), Test 2 (0)    Bilal: Test 3 (7), Test 2 (2)
--   Chahra: Test 1 (3), Test 3 (1)               Dris: Test 1 (2), Test 2 (0)
-- Expected mutual friends: Amina sees Chahra with 1 (Bilal), Chahra sees Amina with 1.
-- =============================================================================

begin;

set local search_path = tanawar, public;

-- Start from scratch: everything these accounts own is deleted with them.
delete from users where matricule like '2099990000%';

insert into users (email, full_name, matricule, password_hash, role, status, verification_status, email_verified_at)
select t.email, t.full_name, t.matricule,
       (select password_hash from users where matricule = '202131012345'),  -- demo1234, as in seed.sql
       'student', 'active', 'approved', now()
  from (values ('amina.test@tanawar.dev',  'Amina Test',  '209999000001'),
               ('bilal.test@tanawar.dev',  'Bilal Test',  '209999000002'),
               ('chahra.test@tanawar.dev', 'Chahra Test', '209999000003'),
               ('dris.test@tanawar.dev',   'Dris Test',   '209999000004')) as t(email, full_name, matricule);

insert into user_settings (user_id) select id from users where matricule like '2099990000%';

insert into user_profiles (user_id, department_id, level)
select u.id, d.id, p.level::study_level
  from (values ('209999000001', 'Informatique',  'L3'),
               ('209999000002', 'Informatique',  'L3'),
               ('209999000003', 'Informatique',  'M1'),
               ('209999000004', 'Informatique',  'L2')) as p(matricule, department, level)
  join users u on u.matricule = p.matricule
  join departments d on d.name = p.department;

insert into user_strong_modules (user_id, position, module_id)
select u.id, x.position, m.id
  from (values ('209999000001', 1, 'BDD'), ('209999000001', 2, 'GL'), ('209999000002', 1, 'RES'),
               ('209999000003', 1, 'IA'),  ('209999000004', 1, 'SDD')) as x(matricule, position, code)
  join users u on u.matricule = x.matricule
  join modules m on m.code = x.code;

-- A favourite module counts as one of the student's modules too (MODULES_OF).
insert into user_favorite_modules (user_id, position, module_id)
select u.id, 1, m.id from users u, modules m where u.matricule = '209999000004' and m.code = 'RES';

-- Friendships: Amina - Bilal and Bilal - Chahra (so Amina and Chahra have one mutual friend).
insert into connections (requester_id, addressee_id, status, responded_at)
select a.id, b.id, 'accepted', now()
  from (values ('209999000001', '209999000002'), ('209999000002', '209999000003')) as c(a, b)
  join users a on a.matricule = c.a
  join users b on b.matricule = c.b;

insert into study_sessions (host_id, module_id, level, type, visibility, title, description, mode, meeting_url, location_id,
                            starts_at, ends_at, seats)
select u.id, m.id, s.level::study_level, 'scheduled', s.visibility::session_visibility, s.title, s.description,
       s.mode::session_mode, s.url, l.id, now() + s.starts_in, now() + s.starts_in + s.duration, s.seats
  from (values
    ('209999000002', 'BDD', 'L3', 'public',  'Test 1', 'For you test: Bases de données, L3, hosted by Bilal.',
     'online', 'https://meet.google.com/tanawar-test-one', null, interval '1 day', interval '60 minutes', 10),
    ('209999000003', 'IA',  'M1', 'public',  'Test 2', 'For you test: Intelligence artificielle, M1, one seat.',
     'onsite', null, 'Amphi A', interval '4 days', interval '90 minutes', 1),
    ('209999000004', 'RES', 'L3', 'private', 'Test 3', 'For you test: Réseaux, L3, private, hosted by Dris.',
     'online', 'https://meet.google.com/tanawar-test-three', null, interval '5 days', interval '60 minutes', 5)
  ) as s(host, code, level, visibility, title, description, mode, url, location, starts_in, duration, seats)
  join users u on u.matricule = s.host
  join modules m on m.code = s.code
  left join locations l on l.name = s.location;

-- Dris takes Test 2's only seat: it shows up full ("Spots available" no longer counts).
select join_session((select s.id from study_sessions s join users h on h.id = s.host_id
                      where s.title = 'Test 2' and h.matricule = '209999000003'),
                    (select id from users where matricule = '209999000004'));

commit;
