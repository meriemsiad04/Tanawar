-- =============================================================================
-- seed.sql — DEVELOPMENT data only. Never run in production.
--   admin@tanawar.dev   / Admin123!
--   sara@tanawar.dev    / Student123!   (and yacine@, lina@, omar@ with the same password)
-- =============================================================================

begin;

set local search_path = tanawar, public;

insert into languages (code, name) values
  ('ar', 'العربية'), ('fr', 'Français'), ('en', 'English'), ('es', 'Español'), ('de', 'Deutsch');

insert into universities (name, city) values
  ('Université des Sciences et de la Technologie Houari Boumediene', 'Alger'),
  ('Université d''Oran 1', 'Oran'),
  ('Université Constantine 1', 'Constantine');

insert into modules (code) values ('ALGO'), ('BDD'), ('WEB'), ('MATH1'), ('RESEAUX');

insert into module_translations (module_id, locale, name)
select m.id, t.locale::app_locale, t.name
  from (values
    ('ALGO',    'en', 'Algorithms'),           ('ALGO',    'fr', 'Algorithmique'),          ('ALGO',    'ar', 'الخوارزميات'),
    ('BDD',     'en', 'Databases'),            ('BDD',     'fr', 'Bases de données'),       ('BDD',     'ar', 'قواعد البيانات'),
    ('WEB',     'en', 'Web development'),      ('WEB',     'fr', 'Développement web'),      ('WEB',     'ar', 'تطوير الويب'),
    ('MATH1',   'en', 'Mathematics 1'),        ('MATH1',   'fr', 'Mathématiques 1'),        ('MATH1',   'ar', 'رياضيات 1'),
    ('RESEAUX', 'en', 'Computer networks'),    ('RESEAUX', 'fr', 'Réseaux informatiques'),  ('RESEAUX', 'ar', 'الشبكات')
  ) as t(code, locale, name)
  join modules m on m.code = t.code;

insert into users (email, password_hash, role, email_verified_at) values
  ('admin@tanawar.dev',  '$2a$10$AZYOU9cMw/r6vIwoUHBh6uVUMAglgOmrzV0bsJa0rfL80ZZEBmIhi', 'admin',   now()),
  ('sara@tanawar.dev',   '$2a$10$EuTqaSfD2SMRcqhKU/OSB.82s0x9C2.8KYvZJydeZZOUgqz/o.wE.', 'student', now()),
  ('yacine@tanawar.dev', '$2a$10$EuTqaSfD2SMRcqhKU/OSB.82s0x9C2.8KYvZJydeZZOUgqz/o.wE.', 'student', now()),
  ('lina@tanawar.dev',   '$2a$10$EuTqaSfD2SMRcqhKU/OSB.82s0x9C2.8KYvZJydeZZOUgqz/o.wE.', 'student', now()),
  ('omar@tanawar.dev',   '$2a$10$EuTqaSfD2SMRcqhKU/OSB.82s0x9C2.8KYvZJydeZZOUgqz/o.wE.', 'student', now());

insert into user_profiles (user_id, first_name, last_name, university_id, study_level)
select u.id, p.first_name, p.last_name, (select min(id) from universities), p.level::study_level
  from (values
    ('admin@tanawar.dev',  'Admin',  'Tanawar', 'other'),
    ('sara@tanawar.dev',   'Sara',   'B.',      'L3'),
    ('yacine@tanawar.dev', 'Yacine', 'K.',      'L3'),
    ('lina@tanawar.dev',   'Lina',   'M.',      'M1'),
    ('omar@tanawar.dev',   'Omar',   'D.',      'L2')
  ) as p(email, first_name, last_name, level)
  join users u on u.email = p.email;

insert into user_settings (user_id) select id from users;

insert into user_languages (user_id, language_code)
select u.id, l.code from users u cross join (values ('ar'), ('fr')) as l(code);

insert into user_modules (user_id, module_id)
select u.id, m.id from users u join modules m on m.code in ('ALGO', 'BDD') where u.role = 'student';

-- One approved session hosted by Sara, capacity 3.
insert into study_sessions (host_id, module_id, language_code, title, description, mode, meeting_url, starts_at, ends_at, capacity)
select u.id, m.id, 'fr', 'Révision SQL : jointures et transactions',
       'On révise les jointures, les index et les transactions ACID.',
       'online', 'https://meet.example.com/tanawar-sql',
       now() + interval '2 days', now() + interval '2 days 2 hours', 3
  from users u, modules m
 where u.email = 'sara@tanawar.dev' and m.code = 'BDD';

select review_session(
  (select id from study_sessions order by id limit 1),
  (select id from users where email = 'admin@tanawar.dev'),
  true);

commit;
