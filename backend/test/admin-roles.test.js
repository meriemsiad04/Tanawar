/**
 * Super admin and moderator: invitation, what each may do, and changing the moderator rights.
 * Needs a throwaway database with the migrations and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("admin API: roles and moderator rights", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { mailer } = await import("../src/mail.js");
  const inbox = [];
  t.mock.method(mailer, "send", async (message) => inbox.push(message));
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  after(async () => {
    server.close();
    await pool.end();
  });

  const call = async (route, { token, body, method = body ? "POST" : "GET" } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    const json = res.headers.get("content-type")?.includes("json");
    return { status: res.status, data: json ? await res.json() : null };
  };
  const login = (matricule, password) => call("/auth/login", { body: { matricule, password } });
  const linkToken = () => /#token=([\w-]+)/.exec(inbox.at(-1).text)[1];

  const boss = (await login("100000000001", "admin1234")).data;
  assert.equal(boss.user.adminRole, "super_admin");
  const admin = boss.token;
  const grant = (permissions, token = admin) => call("/admin/moderator-permissions", { token, method: "PUT", body: { permissions } });
  await grant(["registrations", "sessions", "content", "changelog"]);

  const matricule = String(Date.now()).slice(-12);
  const invite = { fullName: "Test Moderator", email: `m${matricule}@example.com`, matricule, role: "moderator" };
  const created = await call("/admin/operators", { token: admin, body: invite });
  assert.equal(created.status, 201);
  assert.equal(created.data.status, "invited");
  const id = created.data.id;
  assert.equal((await call("/admin/operators", { token: admin, body: invite })).status, 409);

  // The invitation link sets the password once.
  const token = linkToken();
  assert.equal((await call("/auth/accept-invite", { body: { token, password: "short" } })).status, 422);
  assert.equal((await call("/auth/accept-invite", { body: { token, password: "moderator123" } })).status, 204);
  assert.equal((await call("/auth/accept-invite", { body: { token, password: "moderator123" } })).status, 400);
  const signedIn = (await login(matricule, "moderator123")).data;
  assert.deepEqual(signedIn.user.permissions, ["registrations", "sessions", "content", "changelog"]);
  const mod = signedIn.token;

  const students = (await call("/admin/students", { token: admin })).data.items;
  const someone = students.find((s) => s.verificationStatus === "approved").id;
  const status = async (route, options) => (await call(route, { token: mod, ...options })).status;

  await t.test("a moderator reviews registrations and sessions", async () => {
    assert.equal(await status("/admin/students"), 200);
    assert.equal(await status(`/admin/students/${someone}`), 200);
    assert.equal(await status("/admin/sessions"), 200);
    // 404, not 403: allowed to review, there is just no such submission.
    assert.equal(await status("/admin/registrations/999999999/approve", { method: "POST" }), 404);
  });

  await t.test("but can't delete or block students, or manage the team", async () => {
    assert.equal(await status(`/admin/students/${someone}`, { method: "DELETE" }), 403);
    for (const action of ["suspend", "ban", "reinstate"]) {
      assert.equal(await status(`/admin/students/${someone}/${action}`, { body: { reason: "Not allowed for moderators." } }), 403);
    }
    assert.equal(await status("/admin/students", { body: { fullName: "Added By Mod", matricule: "99999999", email: "added@example.com" } }), 403);
    assert.equal(await status("/admin/operators"), 403);
    assert.equal(await status("/admin/operators", { body: { ...invite, role: "super_admin" } }), 403);
    assert.equal(await status(`/admin/operators/${id}`, { method: "PATCH", body: { role: "super_admin" } }), 403);
    assert.equal(await status("/admin/moderator-permissions"), 403);
    assert.equal((await grant(["delete_students"], mod)).status, 403);
  });

  await t.test("the super admin's choice applies to the next request", async () => {
    assert.equal((await grant(["accounts"])).status, 200);
    assert.equal(await status("/admin/sessions"), 403);
    assert.equal(await status("/admin/registrations/999999999/approve", { method: "POST" }), 403);
    assert.equal(await status("/admin/students"), 200); // still needs the directory to suspend someone
    assert.equal((await call("/admin/counts", { token: mod })).data.pendingVerifications, null);
    await grant([]);
    assert.equal(await status("/admin/students"), 403);
    assert.equal((await grant(["operators"])).status, 422);
    await grant(["registrations", "sessions", "content", "changelog"]);
  });

  await t.test("nobody can lock themselves out", async () => {
    const me = boss.user.id;
    assert.equal((await call(`/admin/operators/${me}`, { token: admin, method: "PATCH", body: { role: "moderator" } })).data.code, "SELF_ACTION");
    assert.equal((await call(`/admin/operators/${me}`, { token: admin, method: "DELETE" })).data.code, "SELF_ACTION");
  });

  await t.test("suspending signs the moderator out; removing them ends access", async () => {
    const act = (action, body = {}) => call(`/admin/operators/${id}/${action}`, { token: admin, body });
    assert.equal((await act("suspend", { reason: "short" })).status, 422);
    assert.equal((await act("suspend", { reason: "Testing the suspension of a moderator." })).status, 204);
    assert.equal(await status("/admin/students"), 401);
    assert.equal((await login(matricule, "moderator123")).status, 403);
    assert.equal((await act("reactivate")).status, 204);
    assert.equal((await login(matricule, "moderator123")).status, 200);
    assert.equal((await call(`/admin/operators/${id}`, { token: admin, method: "DELETE" })).status, 204);
    assert.equal((await login(matricule, "moderator123")).status, 401);
  });
});
