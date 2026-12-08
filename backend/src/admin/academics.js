/**
 * /admin/academics: faculties, majors (departments), modules with their levels, the curriculum (which major teaches
 * which module at which level) and the rooms for on-site sessions. Admin only.
 * /catalog: the active part of the same data, for every signed-in user (profile form, Create Session, filters).
 * Contract: docs/academic-management.md.
 */
import { Router } from "express";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { text } from "../auth/validate.js";

export const adminAcademicsRouter = Router();
export const catalogRouter = Router();
const canManage = [requireAuth, requirePermission("academics.manage")];

export const LEVELS = ["L1", "L2", "L3", "M1", "M2", "ING1", "ING2", "ING3", "ING4", "ING5"];

const clean = (value) => text(value).trim().replace(/\s+/g, " ");
const invalid = (fields) => new HttpError(422, "VALIDATION_ERROR", "Check the highlighted fields.", { fields });
const notFound = (what) => new HttpError(404, "NOT_FOUND", `${what} not found.`);
const idOf = (req) => {
  const id = /^\d{1,15}$/.test(req.params.id) ? Number(req.params.id) : null;
  if (!id) throw new HttpError(404, "NOT_FOUND", "Not found.");
  return id;
};

/** Cleaned values of the fields present in `body`; throws 422 { fields } for the ones that are wrong. */
/** An id as the API sends it back (bigint as text, e.g. "8") or as a number → a positive integer, or null. */
const toId = (v) => (Number.isInteger(v) && v > 0 ? v : typeof v === "string" && /^[1-9]\d{0,15}$/.test(v) ? Number(v) : null);

function readFields(body, { partial, fields: wanted }) {
  const out = {};
  const bad = {};
  const has = (k) => body[k] !== undefined;
  const need = (k) => wanted.includes(k) && (!partial || has(k));
  if (need("code")) {
    out.code = clean(body.code).toUpperCase();
    if (!/^[A-Z0-9_-]{2,20}$/.test(out.code)) bad.code = "2 to 20 letters, digits, - or _.";
  }
  if (need("name")) {
    out.name = clean(body.name);
    const max = wanted.includes("code") ? 120 : 200;
    if (out.name.length < 2 || out.name.length > max) bad.name = `Between 2 and ${max} characters.`;
  }
  if (need("facultyId")) {
    out.facultyId = toId(body.facultyId);
    if (!out.facultyId) bad.facultyId = "Choose a faculty.";
  }
  if (need("departmentId")) {
    out.departmentId = toId(body.departmentId);
    if (!out.departmentId) bad.departmentId = "Choose the field (major) this module belongs to.";
  }
  if (wanted.includes("isActive") && has("isActive")) {
    if (typeof body.isActive !== "boolean") bad.isActive = "Must be true or false.";
    else out.isActive = body.isActive;
  }
  if (need("levels")) {
    const levels = Array.isArray(body.levels) ? [...new Set(body.levels)] : null;
    if (!levels || !levels.length || levels.some((l) => !LEVELS.includes(l))) bad.levels = "Pick at least one year of study.";
    else out.levels = levels;
  }
  if (Object.keys(bad).length) throw invalid(bad);
  return out;
}

/** UPDATE with only the given columns. Returns the row, or throws 404. */
async function patch(client, table, id, values, columns, what) {
  const sets = [];
  const params = [id];
  for (const [key, column] of Object.entries(columns)) {
    if (values[key] === undefined) continue;
    params.push(values[key]);
    sets.push(`${column} = $${params.length}`);
  }
  if (!sets.length) {
    const row = (await client.query(`select id from ${table} where id = $1`, [id])).rows[0];
    if (!row) throw notFound(what);
    return row;
  }
  const row = (await client.query(`update ${table} set ${sets.join(", ")} where id = $1 returning id`, params)).rows[0];
  if (!row) throw notFound(what);
  return row;
}

/** Turns a unique violation into 409 { fields } so the form can show it under the field. */
const taken = (err, map) => {
  if (err.code !== "23505") throw err;
  const field = Object.entries(map).find(([k]) => String(err.constraint).includes(k))?.[1] ?? Object.values(map)[0];
  throw new HttpError(409, "ALREADY_EXISTS", "This already exists.", { fields: { [field]: "This already exists." } });
};

const inUse = (what, detail) => new HttpError(409, "IN_USE", `${what} is in use (${detail}). Deactivate it instead.`);

// -----------------------------------------------------------------------------
// Read everything
// -----------------------------------------------------------------------------
adminAcademicsRouter.get("/", canManage, async (req, res) => {
  const [faculties, departments, modules, curriculum, locations] = await Promise.all([
    query(`select f.id, f.code, f.name, f.is_active as "isActive",
                  (select count(*)::int from departments d where d.faculty_id = f.id) as majors,
                  (select count(*)::int from user_profiles p join departments d on d.id = p.department_id where d.faculty_id = f.id) as students
             from faculties f order by f.name`),
    query(`select d.id, d.faculty_id as "facultyId", f.name as faculty, d.name, d.is_active as "isActive",
                  (select count(*)::int from user_profiles p where p.department_id = d.id) as students,
                  (select count(*)::int from department_modules dm where dm.department_id = d.id) as "moduleCount"
             from departments d join faculties f on f.id = d.faculty_id order by f.name, d.name`),
    query(`select m.id, m.code, m.name, m.is_active as "isActive",
                  array(select ml.level::text from module_levels ml where ml.module_id = m.id
                         order by array_position(enum_range(null::study_level), ml.level)) as levels,
                  (select count(*)::int from study_sessions s where s.module_id = m.id) as sessions,
                  (select count(*)::int from study_rooms r where r.module_id = m.id) as rooms,
                  (select count(*)::int from resources r where r.module_id = m.id) as resources
             from modules m order by m.name`),
    query(`select department_id as "departmentId", module_id as "moduleId", level::text as level from department_modules`),
    query(`select l.id, l.name, l.faculty_id as "facultyId", f.name as faculty, l.is_active as "isActive",
                  (select count(*)::int from study_sessions s where s.location_id = l.id) as sessions
             from locations l left join faculties f on f.id = l.faculty_id order by l.name`),
  ]);
  res.json({
    levels: LEVELS,
    faculties: faculties.rows,
    departments: departments.rows,
    modules: modules.rows,
    curriculum: curriculum.rows,
    locations: locations.rows,
  });
});

// -----------------------------------------------------------------------------
// Faculties
// -----------------------------------------------------------------------------
adminAcademicsRouter.post("/faculties", canManage, async (req, res) => {
  const v = readFields(req.body ?? {}, { fields: ["code", "name"] });
  try {
    const row = await queryOne("insert into faculties (code, name) values ($1, $2) returning id", [v.code, v.name]);
    res.status(201).json(row);
  } catch (err) {
    taken(err, { code: "code", name: "name" });
  }
});

adminAcademicsRouter.patch("/faculties/:id", canManage, async (req, res) => {
  const id = idOf(req);
  const v = readFields(req.body ?? {}, { partial: true, fields: ["code", "name", "isActive"] });
  try {
    await transaction((c) => patch(c, "faculties", id, v, { code: "code", name: "name", isActive: "is_active" }, "Faculty"));
  } catch (err) {
    taken(err, { code: "code", name: "name" });
  }
  res.status(204).end();
});

adminAcademicsRouter.delete("/faculties/:id", canManage, async (req, res) => {
  const id = idOf(req);
  const used = await queryOne(
    `select (select count(*)::int from departments where faculty_id = $1) as majors,
            (select count(*)::int from locations where faculty_id = $1) as rooms`,
    [id],
  );
  if (used.majors || used.rooms) throw inUse("This faculty", `${used.majors} majors, ${used.rooms} rooms`);
  const row = await queryOne("delete from faculties where id = $1 returning id", [id]);
  if (!row) throw notFound("Faculty");
  res.status(204).end();
});

// -----------------------------------------------------------------------------
// Majors (departments)
// -----------------------------------------------------------------------------
adminAcademicsRouter.post("/departments", canManage, async (req, res) => {
  const v = readFields(req.body ?? {}, { fields: ["facultyId", "name"] });
  if (!(await queryOne("select 1 from faculties where id = $1", [v.facultyId]))) throw invalid({ facultyId: "Choose a faculty." });
  try {
    res.status(201).json(await queryOne("insert into departments (faculty_id, name) values ($1, $2) returning id", [v.facultyId, v.name]));
  } catch (err) {
    taken(err, { name: "name" });
  }
});

adminAcademicsRouter.patch("/departments/:id", canManage, async (req, res) => {
  const id = idOf(req);
  const v = readFields(req.body ?? {}, { partial: true, fields: ["facultyId", "name", "isActive"] });
  if (v.facultyId && !(await queryOne("select 1 from faculties where id = $1", [v.facultyId]))) throw invalid({ facultyId: "Choose a faculty." });
  try {
    await transaction((c) => patch(c, "departments", id, v, { facultyId: "faculty_id", name: "name", isActive: "is_active" }, "Major"));
  } catch (err) {
    taken(err, { name: "name" });
  }
  res.status(204).end();
});

adminAcademicsRouter.delete("/departments/:id", canManage, async (req, res) => {
  const id = idOf(req);
  const { students } = await queryOne("select count(*)::int as students from user_profiles where department_id = $1", [id]);
  if (students) throw inUse("This major", `${students} students`);
  const row = await queryOne("delete from departments where id = $1 returning id", [id]); // its curriculum goes with it
  if (!row) throw notFound("Major");
  res.status(204).end();
});

// -----------------------------------------------------------------------------
// Modules and the levels they are taught at
// -----------------------------------------------------------------------------
/** Replaces the levels of a module. Curriculum rows of a removed level go with it (foreign key). */
const setLevels = (client, moduleId, levels) =>
  client
    .query("delete from module_levels where module_id = $1 and not (level::text = any($2::text[]))", [moduleId, levels])
    .then(() =>
      client.query(
        `insert into module_levels (module_id, level) select $1, l::study_level from unnest($2::text[]) as l on conflict do nothing`,
        [moduleId, levels],
      ),
    );

adminAcademicsRouter.post("/modules", canManage, async (req, res) => {
  const v = readFields(req.body ?? {}, { fields: ["code", "name", "levels", "departmentId"] });
  if (!(await queryOne("select 1 from departments where id = $1", [v.departmentId]))) throw invalid({ departmentId: "Choose the field (major) this module belongs to." });
  try {
    const row = await transaction(async (c) => {
      const created = (await c.query("insert into modules (code, name) values ($1, $2) returning id", [v.code, v.name])).rows[0];
      await setLevels(c, created.id, v.levels);
      // A new module always belongs to a major at each chosen year: add it to that curriculum.
      await c.query(
        `insert into department_modules (department_id, module_id, level) select $1, $2, l::study_level from unnest($3::text[]) as l on conflict do nothing`,
        [v.departmentId, created.id, v.levels],
      );
      return created;
    });
    res.status(201).json(row);
  } catch (err) {
    taken(err, { code: "code", name: "name" });
  }
});

adminAcademicsRouter.patch("/modules/:id", canManage, async (req, res) => {
  const id = idOf(req);
  const v = readFields(req.body ?? {}, { partial: true, fields: ["code", "name", "isActive", "levels"] });
  try {
    await transaction(async (c) => {
      await patch(c, "modules", id, v, { code: "code", name: "name", isActive: "is_active" }, "Module");
      if (v.levels) await setLevels(c, id, v.levels);
    });
  } catch (err) {
    taken(err, { code: "code", name: "name" });
  }
  res.status(204).end();
});

adminAcademicsRouter.delete("/modules/:id", canManage, async (req, res) => {
  const id = idOf(req);
  const used = await queryOne(
    `select (select count(*)::int from study_sessions where module_id = $1) as sessions,
            (select count(*)::int from study_rooms where module_id = $1) as rooms,
            (select count(*)::int from resources where module_id = $1) as resources,
            (select count(*)::int from user_strong_modules where module_id = $1)
              + (select count(*)::int from user_favorite_modules where module_id = $1) as students`,
    [id],
  );
  const parts = Object.entries(used).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`);
  if (parts.length) throw inUse("This module", parts.join(", "));
  const row = await queryOne("delete from modules where id = $1 returning id", [id]);
  if (!row) throw notFound("Module");
  res.status(204).end();
});

// -----------------------------------------------------------------------------
// Curriculum: the modules one major teaches at one level (replaces the whole set)
// -----------------------------------------------------------------------------
adminAcademicsRouter.put("/curriculum", canManage, async (req, res) => {
  const { level, moduleIds } = req.body ?? {};
  const departmentId = toId(req.body?.departmentId);
  const fields = {};
  if (!departmentId) fields.departmentId = "Choose a major.";
  if (!LEVELS.includes(level)) fields.level = "Choose a level.";
  const ids = Array.isArray(moduleIds) ? [...new Set(moduleIds.map(toId))] : null;
  if (!ids || ids.length > 200 || ids.some((n) => !n)) fields.moduleIds = "Invalid module list.";
  if (Object.keys(fields).length) throw invalid(fields);

  await transaction(async (c) => {
    if (!(await c.query("select 1 from departments where id = $1", [departmentId])).rowCount) throw notFound("Major");
    // Only modules that are taught at this level can be assigned to it.
    const valid = (
      await c.query("select module_id from module_levels where level = $1::study_level and module_id = any($2::bigint[])", [level, ids])
    ).rows.map((r) => Number(r.module_id));
    if (valid.length !== ids.length) throw invalid({ moduleIds: "A module isn't taught at this level." });
    await c.query("delete from department_modules where department_id = $1 and level = $2::study_level", [departmentId, level]);
    await c.query(
      `insert into department_modules (department_id, module_id, level)
       select $1, m, $2::study_level from unnest($3::bigint[]) as m`,
      [departmentId, level, ids],
    );
  });
  res.status(204).end();
});

// -----------------------------------------------------------------------------
// Rooms for on-site sessions
// -----------------------------------------------------------------------------
adminAcademicsRouter.post("/locations", canManage, async (req, res) => {
  const body = req.body ?? {};
  const v = readFields(body, { fields: ["name"] });
  const facultyId = body.facultyId == null ? null : toId(body.facultyId);
  if (body.facultyId != null && !(facultyId && (await queryOne("select 1 from faculties where id = $1", [facultyId])))) {
    throw invalid({ facultyId: "Choose a faculty." });
  }
  if (v.name.length > 120) throw invalid({ name: "Between 2 and 120 characters." });
  try {
    res.status(201).json(await queryOne("insert into locations (name, faculty_id) values ($1, $2) returning id", [v.name, facultyId]));
  } catch (err) {
    taken(err, { name: "name" });
  }
});

adminAcademicsRouter.patch("/locations/:id", canManage, async (req, res) => {
  const id = idOf(req);
  const body = req.body ?? {};
  const v = readFields(body, { partial: true, fields: ["name", "isActive"] });
  if (v.name && v.name.length > 120) throw invalid({ name: "Between 2 and 120 characters." });
  if (body.facultyId !== undefined) {
    const f = body.facultyId === null ? null : toId(body.facultyId);
    if (body.facultyId !== null && !(f && (await queryOne("select 1 from faculties where id = $1", [f])))) throw invalid({ facultyId: "Choose a faculty." });
    v.facultyId = f;
  }
  try {
    await transaction((c) => patch(c, "locations", id, v, { name: "name", isActive: "is_active", facultyId: "faculty_id" }, "Room"));
  } catch (err) {
    taken(err, { name: "name" });
  }
  res.status(204).end();
});

adminAcademicsRouter.delete("/locations/:id", canManage, async (req, res) => {
  const id = idOf(req);
  const { sessions } = await queryOne("select count(*)::int as sessions from study_sessions where location_id = $1", [id]);
  if (sessions) throw inUse("This room", `${sessions} sessions`);
  if (!(await queryOne("delete from locations where id = $1 returning id", [id]))) throw notFound("Room");
  res.status(204).end();
});

// -----------------------------------------------------------------------------
// GET /catalog: what students pick from. Active entries only, as names (the same strings the forms already send).
//   { levels, faculties: [name], majors: [{ name, faculty }], modulesByLevel: { L1: [name] },
//     curriculum: { [major]: { [level]: [module name] } }, locations: [name] }
// -----------------------------------------------------------------------------
catalogRouter.get("/", requireAuth, async (req, res) => {
  const [faculties, majors, modules, curriculum, locations] = await Promise.all([
    query("select name from faculties where is_active order by name"),
    query(`select d.name, f.name as faculty from departments d join faculties f on f.id = d.faculty_id
            where d.is_active and f.is_active order by d.name`),
    query(`select m.name, ml.level::text as level from modules m join module_levels ml on ml.module_id = m.id
            where m.is_active order by m.name`),
    query(`select d.name as major, dm.level::text as level, m.name as module
             from department_modules dm join departments d on d.id = dm.department_id join modules m on m.id = dm.module_id
            where d.is_active and m.is_active order by m.name`),
    query("select name from locations where is_active order by name"),
  ]);
  const modulesByLevel = Object.fromEntries(LEVELS.map((l) => [l, []]));
  for (const r of modules.rows) modulesByLevel[r.level].push(r.name);
  const byMajor = {};
  for (const r of curriculum.rows) ((byMajor[r.major] ??= {})[r.level] ??= []).push(r.module);
  res.json({
    levels: LEVELS,
    faculties: faculties.rows.map((r) => r.name),
    majors: majors.rows,
    modulesByLevel,
    curriculum: byMajor,
    locations: locations.rows.map((r) => r.name),
  });
});
