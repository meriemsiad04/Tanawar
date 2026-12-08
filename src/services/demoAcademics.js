import { LOCATIONS, MODULES_BY_LEVEL } from "../data/sessionOptions.js";

/**
 * Dev stand-in for /admin/academics and /catalog (no VITE_API_URL): the same rules as backend/src/admin/academics.js,
 * kept in localStorage and seeded from the static lists in src/data. Never imported without a DEMO_MODE guard.
 */
const KEY = "tanawar.demoAcademics";
export const LEVEL_LIST = ["L1", "L2", "L3", "M1", "M2", "ING1", "ING2", "ING3", "ING4", "ING5"];
const MAJORS = [
  ["INELEC", "Informatique"], ["INELEC", "Électronique"], ["INELEC", "Génie électrique"], ["INGM", "Génie mécanique"],
  ["INH", "Chimie"], ["BOUDOUAOU", "Économie et gestion"], ["INH", "Mathématiques"], ["INH", "Physique"], ["INH", "Biologie"], ["INIM", "Génie civil"],
];

const err = (status, code, message, fields) => Object.assign(new Error(message), { status, code, details: fields ? { fields } : undefined });
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

function seed() {
  const faculties = ["INGM", "INIM", "INH", "BOUDOUAOU", "INELEC"].map((code, i) => ({ id: i + 1, code, name: code === "BOUDOUAOU" ? "Boudouaou" : code, isActive: true }));
  const departments = MAJORS.map(([code, name], i) => ({ id: i + 1, facultyId: faculties.find((f) => f.code === code).id, name, isActive: true }));
  const modules = [];
  for (const [level, names] of Object.entries(MODULES_BY_LEVEL)) {
    for (const name of names) {
      let m = modules.find((x) => x.name === name);
      if (!m) modules.push((m = { id: modules.length + 1, code: name.normalize("NFD").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 14) || `M${modules.length + 1}`, name, isActive: true, levels: [] }));
      m.levels.push(level);
    }
  }
  const locations = LOCATIONS.map((name, i) => ({ id: i + 1, name, facultyId: null, isActive: true }));
  return { faculties, departments, modules, curriculum: [], locations, next: 1000 };
}

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? seed();
  } catch {
    return seed();
  }
}
const write = (s) => {
  localStorage.setItem(KEY, JSON.stringify(s));
  window.dispatchEvent(new Event("tanawar:academics-changed"));
};
const sortLevels = (levels) => [...levels].sort((a, b) => LEVEL_LIST.indexOf(a) - LEVEL_LIST.indexOf(b));

export function demoAll() {
  const s = read();
  return {
    levels: LEVEL_LIST,
    faculties: s.faculties.map((f) => ({ ...f, majors: s.departments.filter((d) => d.facultyId === f.id).length, students: 0 })),
    departments: s.departments.map((d) => ({
      ...d, faculty: s.faculties.find((f) => f.id === d.facultyId)?.name ?? "", students: 0,
      moduleCount: s.curriculum.filter((c) => c.departmentId === d.id).length,
    })),
    modules: s.modules.map((m) => ({ ...m, levels: sortLevels(m.levels), sessions: 0, rooms: 0, resources: 0 })),
    curriculum: s.curriculum,
    locations: s.locations.map((l) => ({ ...l, faculty: s.faculties.find((f) => f.id === l.facultyId)?.name ?? null, sessions: 0 })),
  };
}

export function demoCatalog() {
  const s = read();
  const modulesByLevel = Object.fromEntries(LEVEL_LIST.map((l) => [l, []]));
  for (const m of s.modules.filter((x) => x.isActive)) for (const l of m.levels) modulesByLevel[l].push(m.name);
  const curriculum = {};
  for (const c of s.curriculum) {
    const d = s.departments.find((x) => x.id === c.departmentId);
    const m = s.modules.find((x) => x.id === c.moduleId);
    if (d?.isActive && m?.isActive) ((curriculum[d.name] ??= {})[c.level] ??= []).push(m.name);
  }
  return {
    levels: LEVEL_LIST,
    faculties: s.faculties.filter((f) => f.isActive).map((f) => f.name),
    majors: s.departments.filter((d) => d.isActive).map((d) => ({ name: d.name, faculty: s.faculties.find((f) => f.id === d.facultyId)?.name })),
    modulesByLevel,
    curriculum,
    locations: s.locations.filter((l) => l.isActive).map((l) => l.name),
  };
}

const KINDS = { faculties: "Faculty", departments: "Major", modules: "Module", locations: "Room" };

function check(s, kind, id, v) {
  const fields = {};
  const others = s[kind].filter((x) => x.id !== id);
  if (v.name !== undefined) {
    const max = kind === "departments" ? 200 : 120;
    if (v.name.length < 2 || v.name.length > max) fields.name = `Between 2 and ${max} characters.`;
    else if (others.some((x) => same(x.name, v.name) && (kind !== "departments" || x.facultyId === (v.facultyId ?? s.departments.find((d) => d.id === id)?.facultyId)))) fields.name = "This already exists.";
  }
  if (v.code !== undefined) {
    if (!/^[A-Z0-9_-]{2,20}$/.test(v.code)) fields.code = "2 to 20 letters, digits, - or _.";
    else if (others.some((x) => x.code === v.code)) fields.code = "This already exists.";
  }
  if (v.levels !== undefined && (!v.levels.length || v.levels.some((l) => !LEVEL_LIST.includes(l)))) fields.levels = "Pick at least one level.";
  if (v.facultyId !== undefined && v.facultyId !== null && !s.faculties.some((f) => f.id === v.facultyId)) fields.facultyId = "Choose a faculty.";
  if (kind === "modules" && id == null) {
    if (!v.levels?.length) fields.levels = "Pick at least one year of study.";
    if (!s.departments.some((d) => d.id === v.departmentId)) fields.departmentId = "Choose the field (major) this module belongs to.";
  }
  if (kind === "departments" && id == null && !v.facultyId) fields.facultyId = "Choose a faculty.";
  if (Object.keys(fields).length) throw err(422, "VALIDATION_ERROR", "Check the highlighted fields.", fields);
}

export function demoSave(kind, id, values) {
  const s = read();
  const v = { ...values };
  if (v.code !== undefined) v.code = v.code.trim().toUpperCase();
  if (v.name !== undefined) v.name = v.name.trim().replace(/\s+/g, " ");
  check(s, kind, id, v);
  if (id == null) {
    const { departmentId, ...rest } = v;
    const created = { id: s.next++, isActive: true, ...(kind === "modules" ? { levels: [] } : {}), ...rest };
    s[kind].push(created);
    if (kind === "modules") s.curriculum.push(...created.levels.map((level) => ({ departmentId, moduleId: created.id, level })));
  } else {
    const row = s[kind].find((x) => x.id === id);
    if (!row) throw err(404, "NOT_FOUND", `${KINDS[kind]} not found.`);
    Object.assign(row, v);
    if (kind === "modules" && v.levels) s.curriculum = s.curriculum.filter((c) => c.moduleId !== id || v.levels.includes(c.level));
  }
  write(s);
}

export function demoDelete(kind, id) {
  const s = read();
  if (kind === "faculties" && (s.departments.some((d) => d.facultyId === id) || s.locations.some((l) => l.facultyId === id))) {
    throw err(409, "IN_USE", "This faculty is in use (it has majors or rooms). Deactivate it instead.");
  }
  s[kind] = s[kind].filter((x) => x.id !== id);
  if (kind === "departments") s.curriculum = s.curriculum.filter((c) => c.departmentId !== id);
  if (kind === "modules") s.curriculum = s.curriculum.filter((c) => c.moduleId !== id);
  write(s);
}

export function demoCurriculum(departmentId, level, moduleIds) {
  const s = read();
  if (moduleIds.some((mid) => !s.modules.find((m) => m.id === mid)?.levels.includes(level))) throw err(422, "VALIDATION_ERROR", "A module isn't taught at this level.", { moduleIds: "A module isn't taught at this level." });
  s.curriculum = [...s.curriculum.filter((c) => !(c.departmentId === departmentId && c.level === level)), ...moduleIds.map((moduleId) => ({ departmentId, moduleId, level }))];
  write(s);
}
