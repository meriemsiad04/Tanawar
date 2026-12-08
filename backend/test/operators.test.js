/**
 * Operators: invitations, roles, granular permissions, suspension, removal, the audit log, and the protection of the
 * super admin. Needs a throwaway database with migrations 001-005 and seed.sql applied:
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("admin API: operators", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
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
    return { status: res.status, data: res.headers.get("content-type")?.includes("json") ? await res.json() : null };
  };
  const login = async (matricule, password) => call("/auth/login", { body: { matricule, password } });
  const tokenFrom = (to) => /accept-invite#token=(\S+)/.exec([...inbox].reverse().find((m) => m.to === to).text)[1];

  const run = Date.now();
  const emailA = `moderator${run}@example.com`;
  const emailB = `second${run}@example.com`;
  const PASSWORD = "operator123";

  const superToken = (await login("100000000001", "admin1234")).data.token;
  const student = (await login("202131012345", "demo1234")).data.token;
  assert.ok(superToken && student);

  await t.test("only operators read; the catalog only has permissions that guard real endpoints", async () => {
    assert.equal((await call("/admin/operators")).status, 401);
    assert.equal((await call("/admin/operators", { token: student })).status, 403);
    const { data } = await call("/admin/operators/permissions", { token: superToken });
    const keys = data.groups.flatMap((g) => g.permissions.map((p) => p.key));
    assert.ok(keys.includes("students.manage") && keys.includes("sessions.moderate"));
    assert.ok(!keys.includes("operators.manage"), "operator management is never assignable");
    const moderator = data.roles.find((r) => r.key === "moderator");
    assert.ok(moderator.permissions.every((k) => keys.includes(k)));
    assert.ok(!moderator.permissions.includes("students.manage"));
  });

  let moderator; // { id }
  await t.test("the super admin invites a moderator: pending, with the role's permissions, and an e-mail", async () => {
    const before = (await call("/admin/operators", { token: superToken })).data.counts;
    const res = await call("/admin/operators", { token: superToken, body: { fullName: "Mona Moderator", email: emailA, role: "moderator" } });
    assert.equal(res.status, 201);
    assert.equal(res.data.status, "invited");
    assert.equal(res.data.role, "moderator");
    assert.ok(res.data.permissions.includes("sessions.moderate") && !res.data.permissions.includes("students.manage"));
    assert.equal(res.data.emailSent, true);
    moderator = res.data;
    const after = (await call("/admin/operators", { token: superToken })).data.counts;
    assert.equal(after.invited, before.invited + 1);
    assert.ok(inbox.some((m) => m.to === emailA && m.text.includes("/accept-invite#token=")));
  });

  await t.test("invitation validation: duplicate e-mail, a second super admin, unknown permissions", async () => {
    const post = (body) => call("/admin/operators", { token: superToken, body: { fullName: "Some Person", email: `x${run}@example.com`, role: "admin", ...body } });
    assert.equal((await post({ email: emailA })).data.code, "EMAIL_TAKEN");
    assert.equal((await post({ role: "super_admin" })).status, 422);
    assert.equal((await post({ role: "student" })).status, 422);
    assert.equal((await post({ permissions: ["made.up"] })).status, 422);
    assert.equal((await post({ permissions: ["operators.manage"] })).status, 422);
    assert.equal((await post({ email: "nope" })).status, 422);
  });

  await t.test("an invited operator can't sign in; the link activates them once", async () => {
    const link = tokenFrom(emailA);
    assert.equal((await login(moderator.matricule, PASSWORD)).status, 401);
    assert.equal((await call("/operator-invitations/lookup", { body: { token: "nope" } })).status, 404);
    const lookup = await call("/operator-invitations/lookup", { body: { token: link } });
    assert.equal(lookup.data.email, emailA);
    assert.equal((await call("/operator-invitations/accept", { body: { token: link, password: "short" } })).status, 422);
    const accepted = await call("/operator-invitations/accept", { body: { token: link, password: PASSWORD } });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.user.operatorRole, "moderator");
    assert.equal((await call("/operator-invitations/accept", { body: { token: link, password: PASSWORD } })).status, 404);
    assert.equal((await login(moderator.matricule, PASSWORD)).status, 200);
  });

  let modToken;
  await t.test("backend authorization follows the granted permissions, not the UI", async () => {
    modToken = (await login(moderator.matricule, PASSWORD)).data.token;
    assert.equal((await call("/admin/sessions", { token: modToken })).status, 200);
    assert.equal((await call("/admin/students", { token: modToken })).status, 403);
    assert.equal((await call("/admin/students", { method: "POST", token: modToken, body: {} })).status, 403);
    assert.equal((await call("/admin/academics", { token: modToken })).status, 403);
    assert.equal((await call("/admin/changelog", { token: modToken })).status, 403);
    // Operator management is the super admin's alone.
    const mine = (await call("/admin/operators", { token: modToken })).data;
    assert.equal(mine.canManage, false);
    assert.ok(mine.items.filter((o) => o.id !== moderator.id).every((o) => o.permissions === null), "others' permissions stay hidden");
    assert.equal((await call("/admin/operators", { token: modToken, body: { fullName: "Evil Admin", email: `e${run}@example.com`, role: "admin" } })).status, 403);
    assert.equal((await call(`/admin/operators/${moderator.id}`, { token: modToken, method: "PATCH", body: { role: "admin" } })).status, 403);
    assert.equal((await call(`/admin/operators/${moderator.id}`, { token: modToken, method: "PATCH", body: { permissions: ["students.manage"] } })).status, 403);
  });

  await t.test("permission changes take effect on the very next request", async () => {
    const patch = (permissions) => call(`/admin/operators/${moderator.id}`, { token: superToken, method: "PATCH", body: { permissions } });
    const granted = await patch(["students.view", "sessions.view"]);
    assert.equal(granted.status, 200);
    assert.deepEqual(granted.data.permissions, ["students.view", "sessions.view"]);
    assert.equal((await call("/admin/students", { token: modToken })).status, 200);
    assert.equal((await call("/admin/sessions", { token: modToken })).status, 200);
    // Moderating needs viewing: the prerequisite is added for them.
    const implied = await patch(["sessions.moderate"]);
    assert.deepEqual(implied.data.permissions, ["sessions.view", "sessions.moderate"]);
    assert.equal((await call("/admin/students", { token: modToken })).status, 403);
    assert.notEqual((await call("/admin/sessions/00000000-0000-0000-0000-000000000000/approve", { token: modToken, method: "POST" })).status, 403, "allowed, so it reaches the lookup");
    await patch([]);
    assert.equal((await call("/admin/sessions", { token: modToken })).status, 403);
    assert.equal((await patch(["bogus"])).status, 422);
  });

  await t.test("a role change without permissions resets to that role's defaults; there is only one super admin", async () => {
    const admin = await call(`/admin/operators/${moderator.id}`, { token: superToken, method: "PATCH", body: { role: "admin" } });
    assert.equal(admin.data.role, "admin");
    assert.ok(admin.data.permissions.includes("students.manage"));
    assert.equal((await call(`/admin/operators/${moderator.id}`, { token: superToken, method: "PATCH", body: { role: "super_admin" } })).status, 422);
    // An administrator, however powerful, can't manage operators.
    assert.equal((await call("/admin/operators", { token: modToken, body: { fullName: "Evil Admin", email: `e${run}@example.com`, role: "admin" } })).status, 403);
    assert.equal((await call("/admin/students", { token: modToken })).status, 200);
    await call(`/admin/operators/${moderator.id}`, { token: superToken, method: "PATCH", body: { role: "moderator" } });
  });

  await t.test("the super admin is protected: by the API and by the database", async () => {
    const list = (await call("/admin/operators", { token: superToken })).data;
    const me = list.items.find((o) => o.id === list.me);
    assert.equal(me.role, "super_admin");
    assert.equal(list.items.filter((o) => o.role === "super_admin").length, 1);
    for (const [route, opts] of [
      [`/admin/operators/${me.id}`, { method: "PATCH", body: { role: "admin" } }],
      [`/admin/operators/${me.id}/suspend`, { body: { reason: "testing the protection" } }],
      [`/admin/operators/${me.id}`, { method: "DELETE" }],
    ]) assert.equal((await call(route, { token: superToken, ...opts })).data.code, "SELF_ACTION");
    for (const sql of [
      "update operators set role = 'admin' where role = 'super_admin'",
      "update operators set status = 'suspended', suspended_at = now() where role = 'super_admin'",
      "delete from operators where role = 'super_admin'",
      "update users set status = 'suspended' where id in (select user_id from operators where role = 'super_admin')",
      "update users set deleted_at = now() where id in (select user_id from operators where role = 'super_admin')",
    ]) await assert.rejects(pool.query(sql), /SUPER_ADMIN_PROTECTED/);
    // A second super admin can't be made, even by SQL.
    await assert.rejects(pool.query("update operators set role = 'super_admin' where user_id = (select id from users where public_id = $1)", [moderator.id]));
  });

  await t.test("suspending signs the operator out at once; reactivating restores them", async () => {
    const path = (name) => `/admin/operators/${moderator.id}/${name}`;
    assert.equal((await call(path("suspend"), { token: superToken, body: { reason: "short" } })).data.code, "REASON_REQUIRED");
    assert.equal((await call(path("reactivate"), { token: superToken, method: "POST" })).data.code, "INVALID_TRANSITION");
    assert.equal((await call(path("suspend"), { token: superToken, body: { reason: "Left the moderation team for now" } })).status, 204);
    assert.equal((await call("/admin/sessions", { token: modToken })).status, 401, "their sessions were ended");
    assert.equal((await login(moderator.matricule, PASSWORD)).data.code, "ACCOUNT_SUSPENDED");
    assert.equal((await call(path("suspend"), { token: superToken, body: { reason: "Left the moderation team for now" } })).data.code, "INVALID_TRANSITION");
    const suspended = (await call("/admin/operators?status=suspended", { token: superToken })).data;
    assert.ok(suspended.items.some((o) => o.id === moderator.id && o.statusReason === "Left the moderation team for now"));
    assert.equal((await call(path("reactivate"), { token: superToken, method: "POST" })).status, 204);
    modToken = (await login(moderator.matricule, PASSWORD)).data.token;
    assert.equal((await call("/admin/operators", { token: modToken })).status, 200);
  });

  let second;
  await t.test("resending an invitation replaces the link; revoking it kills the account", async () => {
    second = (await call("/admin/operators", { token: superToken, body: { fullName: "Sam Second", email: emailB, role: "admin", permissions: ["students.view"] } })).data;
    assert.deepEqual(second.permissions, ["students.view"]);
    const first = tokenFrom(emailB);
    assert.equal((await call(`/admin/operators/${second.id}/suspend`, { token: superToken, body: { reason: "Not active yet, so no" } })).data.code, "INVALID_TRANSITION");
    assert.equal((await call(`/admin/operators/${second.id}/resend-invite`, { token: superToken, method: "POST" })).status, 200);
    const next = tokenFrom(emailB);
    assert.notEqual(first, next);
    assert.equal((await call("/operator-invitations/lookup", { body: { token: first } })).status, 404);
    assert.equal((await call("/operator-invitations/lookup", { body: { token: next } })).status, 200);
    assert.equal((await call(`/admin/operators/${moderator.id}/resend-invite`, { token: superToken, method: "POST" })).data.code, "INVALID_TRANSITION");

    assert.equal((await call(`/admin/operators/${second.id}`, { token: superToken, method: "DELETE" })).status, 204);
    assert.equal((await call("/operator-invitations/lookup", { body: { token: next } })).status, 404);
    // The e-mail is free again.
    const again = await call("/admin/operators", { token: superToken, body: { fullName: "Sam Second", email: emailB, role: "moderator" } });
    assert.equal(again.status, 201);
    await call(`/admin/operators/${again.data.id}`, { token: superToken, method: "DELETE" });
  });

  await t.test("removing an operator ends their access for good", async () => {
    assert.equal((await call(`/admin/operators/${moderator.id}`, { token: superToken, method: "DELETE", body: { reason: "End of the semester" } })).status, 204);
    assert.equal((await call("/admin/sessions", { token: modToken })).status, 401);
    assert.equal((await login(moderator.matricule, PASSWORD)).status, 401);
    assert.equal((await call(`/admin/operators/${moderator.id}`, { token: superToken, method: "DELETE" })).status, 404);
    const list = (await call("/admin/operators", { token: superToken })).data.items;
    assert.ok(!list.some((o) => o.id === moderator.id));
  });

  await t.test("search, filters and counts come from the database", async () => {
    const mine = await call(`/admin/operators?q=${encodeURIComponent("Admin Tanawar")}&role=super_admin&status=active`, { token: superToken });
    assert.equal(mine.data.items.length, 1);
    assert.equal((await call("/admin/operators?role=hacker", { token: superToken })).status, 400);
    assert.equal((await call("/admin/operators?q=%25", { token: superToken })).data.items.length, 0, "% is not a wildcard");
    const { counts, items } = (await call("/admin/operators", { token: superToken })).data;
    for (const status of ["active", "invited", "suspended"]) assert.equal(counts[status], items.filter((o) => o.status === status).length);
  });

  await t.test("every operator action is in the audit log with who, what and when", async () => {
    const log = (await call("/admin/changelog?category=operators&pageSize=100", { token: superToken })).data;
    const actions = log.items.filter((e) => e.target?.label === "Mona Moderator").map((e) => e.action);
    for (const a of ["operator_invited", "operator_activated", "operator_permissions_changed", "operator_role_changed", "operator_suspended", "operator_reactivated", "operator_removed"]) {
      assert.ok(actions.includes(a), `${a} is logged`);
    }
    const suspended = log.items.find((e) => e.action === "operator_suspended" && e.target.label === "Mona Moderator");
    assert.equal(suspended.actor.name, "Admin Tanawar");
    assert.equal(suspended.reason, "Left the moderation team for now");
    assert.ok(Date.now() - new Date(suspended.at) < 10 * 60 * 1000);
    const perms = log.items.find((e) => e.action === "operator_permissions_changed");
    assert.equal(perms.changes[0].field, "permissions");
    // Append-only for the API's database role.
    await assert.rejects(pool.query("update admin_audit_log set reason = 'x'"), /permission denied/);
    await assert.rejects(pool.query("delete from admin_audit_log"), /permission denied/);
  });

  await t.test("the existing student and admin features still work for the super admin", async () => {
    assert.equal((await call("/admin/students", { token: superToken })).status, 200);
    assert.equal((await call("/admin/sessions", { token: superToken })).status, 200);
    assert.equal((await call("/admin/overview", { token: superToken })).status, 200);
    assert.equal((await call("/admin/study-rooms", { token: superToken })).status, 200);
    assert.equal((await call("/admin/academics", { token: superToken })).status, 200);
    assert.equal((await call("/admin/students", { token: student })).status, 403);
  });
});
