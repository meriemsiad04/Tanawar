-- =============================================================================
-- 003_catalog.sql — the academic catalog: session rooms, majors, modules, curriculum (which major teaches which
-- module at which level, with a small demo dataset) and the unique-name indexes the admin panel needs
-- (docs/academic-management.md). Merges the former 003_locations, 004_majors_modules, 006_major_modules_demo and
-- 007_academics_admin. Run as tanawar_owner. Safe to run more than once, so a database that already has any of
-- those four can simply run this file. The data is placeholder/demo data: replace it from the admin panel.
-- =============================================================================

begin;

set local search_path = tanawar, public;

-- ----- Rooms for on-site sessions (same names as LOCATIONS in src/data/sessionOptions.js) 
insert into locations (name) values
  ('Amphi A'), ('Amphi B'), ('Bloc 2, Salle 7'), ('Bloc 5, Salle 12'), ('Bibliothèque Centrale')
on conflict (name) do nothing;

-- ----- Majors and modules the profile form offers -------------------------
insert into departments (faculty_id, name)
select f.id, d.name
  from (values ('INELEC', 'Informatique'), ('INELEC', 'Électronique'), ('INELEC', 'Génie électrique'),
               ('INGM', 'Génie mécanique'), ('INH', 'Chimie'), ('BOUDOUAOU', 'Économie et gestion'),
               ('INH', 'Mathématiques'), ('INH', 'Physique'), ('INH', 'Biologie'), ('INIM', 'Génie civil')) as d(faculty, name)
  join faculties f on f.code = d.faculty
on conflict (faculty_id, name) do nothing;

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

-- ----- Curriculum: which modules each major teaches per level, plus a small demo dataset 
create table if not exists department_modules (
  department_id bigint not null references departments (id) on delete cascade,
  module_id     bigint not null,
  level         study_level not null,
  created_at    timestamptz not null default now(),
  primary key (department_id, module_id, level),
  -- The module must really be taught at that level.
  constraint department_modules_level_fk foreign key (module_id, level)
    references module_levels (module_id, level) on delete cascade
);
create index if not exists department_modules_module_idx on department_modules (module_id, level);

-- A readable listing: major -> level -> module (for the demo and for quick checks).
create or replace view v_major_modules as
select f.code as faculty, d.name as major, dm.level, m.code as module_code, m.name as module
  from department_modules dm
  join departments d on d.id = dm.department_id
  join faculties   f on f.id = d.faculty_id
  join modules     m on m.id = dm.module_id;

-- ----- Demo data -------------------------------------------------------------
insert into department_modules (department_id, module_id, level)
select d.id, m.id, x.level::study_level
  from (values
    -- Informatique
    ('Informatique', 'L1', 'ALGO1'), ('Informatique', 'L1', 'ANA1'), ('Informatique', 'L1', 'ALG1'), ('Informatique', 'L1', 'SM1'),
    ('Informatique', 'L2', 'ALGOAV'), ('Informatique', 'L2', 'SDD'), ('Informatique', 'L2', 'PROBA'), ('Informatique', 'L2', 'ARCHI'),
    ('Informatique', 'L3', 'BDD'), ('Informatique', 'L3', 'RES'), ('Informatique', 'L3', 'SE'), ('Informatique', 'L3', 'GL'), ('Informatique', 'L3', 'COMP'),
    ('Informatique', 'M1', 'IA'), ('Informatique', 'M1', 'SECINFO'), ('Informatique', 'M1', 'SYSDIST'), ('Informatique', 'M1', 'BIGDATA'),
    ('Informatique', 'M2', 'DL'), ('Informatique', 'M2', 'CLOUD'), ('Informatique', 'M2', 'METHO'),
    -- Électronique
    ('Électronique', 'L1', 'ANA1'), ('Électronique', 'L1', 'ALG1'), ('Électronique', 'L1', 'ELEC'),
    ('Électronique', 'ING1', 'PHYS1'), ('Électronique', 'ING1', 'ANA1'),
    ('Électronique', 'ING2', 'ELECTRONIQUE'), ('Électronique', 'ING2', 'ANA2'), ('Électronique', 'ING2', 'PROBASTAT'),
    ('Électronique', 'ING3', 'RES'), ('Électronique', 'ING4', 'SECSYS'),
    -- Génie électrique
    ('Génie électrique', 'L1', 'ELEC'), ('Génie électrique', 'L1', 'ANA1'),
    ('Génie électrique', 'ING1', 'PHYS1'), ('Génie électrique', 'ING2', 'ELECTRONIQUE'), ('Génie électrique', 'ING5', 'GP'),
    -- Économie et gestion
    ('Économie et gestion', 'L1', 'ANA1'), ('Économie et gestion', 'L2', 'PROBA'),
    ('Économie et gestion', 'ING2', 'PROBASTAT'), ('Économie et gestion', 'ING5', 'GP')
  ) as x(major, level, code)
  join departments d on d.name = x.major
  join modules m on m.code = x.code
on conflict do nothing;

-- ----- Academic admin: curriculum table is part of the real schema + case-insensitive unique names 
-- Case-insensitive uniqueness, so "informatique" cannot be added next to "Informatique".
create unique index if not exists departments_faculty_lname_uk on departments (faculty_id, lower(btrim(name)));
create unique index if not exists modules_lname_uk on modules (lower(btrim(name)));
create unique index if not exists faculties_lname_uk on faculties (lower(btrim(name)));
create unique index if not exists locations_lname_uk on locations (lower(btrim(name)));

commit;
