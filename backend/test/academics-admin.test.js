/**
 * End-to-end tests for academic management (docs/academic-management.md): access, validation, duplicates, the
 * "in use" rules, curriculum, and that /catalog follows what the admin changes.
 * Needs a throwaway database with migrations 001-004 and seed.sql:
 *   TEST_DATABASE_URL=postgres://tanawar_app:...@localhost:5432/tanawar_test npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("academic management API", { skip: !url && "set TEST_DATABASE_URL to run" }, async () => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  after(async () => {
    await pool.query("delete from modules where code like 'ZTEST%'");
    await pool.query("delete from departments where name like 'ZTest%'");
    await pool.query("delete from faculties where code like 'ZTEST%'");
    await pool.query("delete from locations where name like 'ZTest%'");
    server.close();
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const login = async (matricule, password = "demo1234") =>
    (await call("/auth/login", { method: "POST", body: { matricule, password } })).data.token;
  const student = await login("202131012345");
  const admin = await login("100000000001", "admin1234");
  const adm = (route, opts = {}) => call(`/admin/academics${route}`, { ...opts, token: admin });

  // Access
  assert.equal((await call("/admin/academics")).status, 401);
  assert.equal((await call("/admin/academics", { token: student })).status, 403);
  assert.equal((await call("/catalog")).status, 401);

  // Faculty
  assert.equal((await adm("/faculties", { method: "POST", body: { code: "x", name: "" } })).status, 422);
  const fac = await adm("/faculties", { method: "POST", body: { code: "ztest1", name: "ZTest Faculty" } });
  assert.equal(fac.status, 201);
  assert.equal((await adm("/faculties", { method: "POST", body: { code: "ZTEST1", name: "Other ZTest" } })).status, 409);

  // Major
  const major = await adm("/departments", { method: "POST", body: { facultyId: fac.data.id, name: "ZTest Major" } });
  assert.equal(major.status, 201);
  const dup = await adm("/departments", { method: "POST", body: { facultyId: fac.data.id, name: "ztest major" } });
  assert.equal(dup.status, 409);
  assert.ok(dup.data.fields.name);
  assert.equal((await adm("/departments", { method: "POST", body: { facultyId: 999999, name: "ZTest Nope" } })).status, 422);
  assert.equal((await adm(`/faculties/${fac.data.id}`, { method: "DELETE" })).status, 409); // has a major

  // Module + levels
  assert.equal((await adm("/modules", { method: "POST", body: { code: "ZTEST1", name: "ZTest Module", levels: [], departmentId: major.data.id } })).status, 422);
  const mod = await adm("/modules", { method: "POST", body: { code: "ztest1", name: "ZTest Module", levels: ["L1", "L2"], departmentId: major.data.id } });
  assert.equal(mod.status, 201);

  // Curriculum: only for a level the module is taught at
  const put = (level, moduleIds) => adm("/curriculum", { method: "PUT", body: { departmentId: major.data.id, level, moduleIds } });
  assert.equal((await put("L3", [mod.data.id])).status, 422);
  assert.equal((await put("L1", [mod.data.id])).status, 204);
  let all = (await adm("/")).data;
  assert.deepEqual(all.modules.find((m) => m.id === mod.data.id).levels, ["L1", "L2"]);
  assert.ok(all.curriculum.some((c) => c.departmentId === major.data.id && c.moduleId === mod.data.id && c.level === "L1"));

  // The student catalog follows
  let cat = (await call("/catalog", { token: student })).data;
  assert.ok(cat.modulesByLevel.L1.includes("ZTest Module"));
  assert.deepEqual(cat.curriculum["ZTest Major"].L1, ["ZTest Module"]);
  assert.ok(cat.majors.some((m) => m.name === "ZTest Major" && m.faculty === "ZTest Faculty"));

  // Removing a level removes its curriculum; deactivating hides from the catalog
  assert.equal((await adm(`/modules/${mod.data.id}`, { method: "PATCH", body: { levels: ["L2"] } })).status, 204);
  all = (await adm("/")).data;
  // A new module joins its major's curriculum at each of its levels: dropping L1 removes only the L1 entry.
  assert.ok(!all.curriculum.some((c) => c.moduleId === mod.data.id && c.level === "L1"));
  assert.ok(all.curriculum.some((c) => c.moduleId === mod.data.id && c.level === "L2"));
  assert.equal((await adm(`/modules/${mod.data.id}`, { method: "PATCH", body: { isActive: false } })).status, 204);
  cat = (await call("/catalog", { token: student })).data;
  assert.ok(!cat.modulesByLevel.L2.includes("ZTest Module"));
  assert.equal((await adm(`/modules/${mod.data.id}`, { method: "PATCH", body: { isActive: "no" } })).status, 422);
  assert.equal((await adm("/modules/999999", { method: "PATCH", body: { name: "Whatever" } })).status, 404);

  // Modules used by sessions can't be deleted
  const used = all.modules.find((m) => m.sessions > 0);
  if (used) assert.equal((await adm(`/modules/${used.id}`, { method: "DELETE" })).status, 409);

  // Rooms
  const room = await adm("/locations", { method: "POST", body: { name: "ZTest Room" } });
  assert.equal(room.status, 201);
  assert.equal((await adm("/locations", { method: "POST", body: { name: "ztest room" } })).status, 409);
  assert.equal((await adm(`/locations/${room.data.id}`, { method: "DELETE" })).status, 204);

  // Cleanup order: module, major, faculty
  assert.equal((await adm(`/modules/${mod.data.id}`, { method: "DELETE" })).status, 204);
  assert.equal((await adm(`/departments/${major.data.id}`, { method: "DELETE" })).status, 204);
  assert.equal((await adm(`/faculties/${fac.data.id}`, { method: "DELETE" })).status, 204);
});
