-- =============================================================================
-- seed.sql — DEVELOPMENT data only. Never run in production.
-- Same sign-in as the frontend dev demo (sign in with the matricule):
--   admin    100000000001 / admin1234
--   student  202131012345 / demo1234   (Sara, approved)
--   student  202131012346 / demo1234   (Yacine, approved)
--   student  202131012347 / demo1234   (Lina, approved)
--   student  202131012348 / demo1234   (Omar, PENDING: waiting in the admin queue)
-- Students are created through register_user() + review_registration(),
-- exactly like the real API would, so the seed also exercises those paths.
-- =============================================================================

begin;

set local search_path = tanawar, public;

-- Placeholder departments (the frontend's MAJORS list) until the admin
-- enters the real UMBB departments of each faculty.
insert into departments (faculty_id, name)
select f.id, d.name
  from (values ('INELEC', 'Informatique'), ('INELEC', 'Électronique'), ('INELEC', 'Génie électrique'),
               ('INGM', 'Génie mécanique'), ('INH', 'Chimie'), ('BOUDOUAOU', 'Économie et gestion')) as d(faculty, name)
  join faculties f on f.code = d.faculty
on conflict (faculty_id, name) do nothing;

-- Placeholder locations (the frontend's LOCATIONS list).
insert into locations (name) values
  ('Amphi A'), ('Amphi B'), ('Bloc 2, Salle 7'), ('Bloc 5, Salle 12'), ('Bibliothèque Centrale')
on conflict (name) do nothing; -- already there after 003_catalog.sql

-- Modules and their levels (the frontend's MODULES_BY_LEVEL).
insert into modules (code, name) values
  ('ALGO1', 'Algorithmique 1'), ('ANA1', 'Analyse 1'), ('ALG1', 'Algèbre 1'), ('SM1', 'Structure machine 1'),
  ('ELEC', 'Électricité'), ('ALGOAV', 'Algorithmique avancée'), ('ANA2', 'Analyse 2'), ('SDD', 'Structures de données'),
  ('PROBA', 'Probabilités'), ('ARCHI', 'Architecture des ordinateurs'), ('BDD', 'Bases de données'), ('RES', 'Réseaux'),
  ('SE', 'Systèmes d’exploitation'), ('GL', 'Génie logiciel'), ('COMP', 'Compilation'), ('IA', 'Intelligence artificielle'),
  ('SECINFO', 'Sécurité informatique'), ('SYSDIST', 'Systèmes distribués'), ('BIGDATA', 'Big Data'),
  ('DL', 'Apprentissage profond'), ('CLOUD', 'Cloud computing'), ('METHO', 'Méthodologie de recherche'),
  ('ALGO', 'Algorithmique'), ('PHYS1', 'Physique 1'), ('PROBASTAT', 'Probabilités et statistiques'),
  ('ELECTRONIQUE', 'Électronique'), ('ARCHILOG', 'Architecture logicielle'), ('SECSYS', 'Sécurité des systèmes'),
  ('PFE', 'Projet de fin d’études'), ('GP', 'Gestion de projet')
on conflict do nothing;

insert into module_levels (module_id, level)
select m.id, l.level::study_level
  from (values
    ('L1', 'ALGO1'), ('L1', 'ANA1'), ('L1', 'ALG1'), ('L1', 'SM1'), ('L1', 'ELEC'),
    ('L2', 'ALGOAV'), ('L2', 'ANA2'), ('L2', 'SDD'), ('L2', 'PROBA'), ('L2', 'ARCHI'),
    ('L3', 'BDD'), ('L3', 'RES'), ('L3', 'SE'), ('L3', 'GL'), ('L3', 'COMP'),
    ('M1', 'IA'), ('M1', 'SECINFO'), ('M1', 'SYSDIST'), ('M1', 'BIGDATA'),
    ('M2', 'DL'), ('M2', 'CLOUD'), ('M2', 'METHO'),
    ('ING1', 'ANA1'), ('ING1', 'ALG1'), ('ING1', 'ALGO'), ('ING1', 'PHYS1'),
    ('ING2', 'ANA2'), ('ING2', 'PROBASTAT'), ('ING2', 'SDD'), ('ING2', 'ELECTRONIQUE'),
    ('ING3', 'BDD'), ('ING3', 'RES'), ('ING3', 'SE'), ('ING3', 'GL'),
    ('ING4', 'ARCHILOG'), ('ING4', 'SECSYS'), ('ING4', 'IA'), ('ING4', 'CLOUD'),
    ('ING5', 'PFE'), ('ING5', 'BIGDATA'), ('ING5', 'GP'), ('ING5', 'SYSDIST')
  ) as l(level, code)
  join modules m on m.code = l.code
on conflict do nothing;

-- Admin (created directly: admins do not go through student verification).
insert into users (email, full_name, matricule, password_hash, role, verification_status, email_verified_at)
values ('admin@tanawar.dev', 'Admin Tanawar', '100000000001',
        '$2a$10$iwtZ20JSiySVP8M41zKE6uTabGHhtp7.LABbkYwWDNwBl9Us5mLMS', 'admin', 'approved', now());
insert into user_settings (user_id) select id from users where matricule = '100000000001';
-- The one super admin (migration 005).
insert into operators (user_id, role, status, activated_at) select id, 'super_admin', 'active', now() from users where matricule = '100000000001';

-- Students: register (pending) ...
select register_user('email', s.email, '$2a$10$FzT62LjPryLw/ACppYqnS.GVRI7kk7eOUEt5KKpzehS2NwE9gHorS', null,
                     s.full_name, s.matricule, 'student_card', 'dev/verification/' || s.matricule || '.jpg',
                     'carte-etudiant.jpg', 'image/jpeg', 123456, encode(sha256(convert_to(s.matricule, 'UTF8')), 'hex'))
  from (values ('sara@tanawar.dev',   'Sara Benali',    '202131012345'),
               ('yacine@tanawar.dev', 'Yacine Kaci',    '202131012346'),
               ('lina@tanawar.dev',   'Lina Hamidi',    '202131012347'),
               ('omar@tanawar.dev',   'Omar Djebbar',   '202131012348')) as s(email, full_name, matricule);

-- ... then the admin approves three of them (Omar stays pending).
select review_registration(vs.id, (select id from users where matricule = '100000000001'), true)
  from verification_submissions vs
  join users u on u.id = vs.user_id
 where u.matricule in ('202131012345', '202131012346', '202131012347');

-- Profiles (profile setup step) for the approved students.
insert into user_profiles (user_id, department_id, level, bio)
select u.id, d.id, p.level::study_level, p.bio
  from (values ('202131012345', 'Informatique', 'L3', 'L3 Informatique. J’anime des révisions SQL avant les examens.'),
               ('202131012346', 'Informatique', 'L3', null),
               ('202131012347', 'Électronique', 'M1', null)) as p(matricule, department, level, bio)
  join users u on u.matricule = p.matricule
  join departments d on d.name = p.department;

insert into user_strong_modules (user_id, position, module_id)
select u.id, x.position, m.id
  from (values ('202131012345', 1, 'BDD'), ('202131012345', 2, 'GL'), ('202131012346', 1, 'RES')) as x(matricule, position, code)
  join users u on u.matricule = x.matricule
  join modules m on m.code = x.code;

-- A public online session hosted by Sara (3 seats) ...
insert into study_sessions (host_id, module_id, level, type, visibility, title, description, mode, meeting_url, starts_at, ends_at, seats)
select u.id, m.id, 'L3', 'scheduled', 'public', 'Révision SQL : jointures et transactions',
       'On révise les jointures, les index et les transactions ACID.', 'online', 'https://meet.google.com/abc-defg-hij',
       now() + interval '2 days', now() + interval '2 days 1 hour', 3
  from users u, modules m where u.matricule = '202131012345' and m.code = 'BDD';

-- ... and a private on-site session hosted by Yacine.
insert into study_sessions (host_id, module_id, level, type, visibility, title, description, mode, location_id, starts_at, ends_at, seats)
select u.id, m.id, 'L3', 'scheduled', 'private', 'Modèle OSI en 1 heure',
       'Exercices type examen sur les couches OSI.', 'onsite', (select id from locations where name = 'Amphi B'),
       now() + interval '3 days', now() + interval '3 days 90 minutes', 20
  from users u, modules m where u.matricule = '202131012346' and m.code = 'RES';

select join_session((select id from study_sessions where title like 'Révision SQL%'),
                    (select id from users where matricule = '202131012347'));

-- A Study With Me room opened by Lina.
insert into study_rooms (title, module_id, description, created_by)
select 'Révisions IA, silence complet', m.id, 'Pomodoro 50/10', u.id
  from users u, modules m where u.matricule = '202131012347' and m.code = 'IA';

commit;
