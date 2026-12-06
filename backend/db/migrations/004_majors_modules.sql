-- =============================================================================
-- 004_majors_modules.sql — every major (department) and module the profile form offers.
-- Same lists as MAJORS (src/data/profileOptions.js) and MODULES_BY_LEVEL (sessionOptions.js).
-- Placeholders until UMBB's real departments are entered from the admin panel (the faculty of
-- the last four majors is a guess). Safe to run more than once. Run as tanawar_owner.
-- =============================================================================

begin;

set local search_path = tanawar, public;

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

commit;
