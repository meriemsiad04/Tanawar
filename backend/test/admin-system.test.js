/**
 * Admin "System" end to end: operator roles on /admin, invitations, suspend / reactivate / remove, platform settings
 * (and that they are applied), the change log with its filters, and sign-ins with forced sign-out.
 * Needs a throwaway database with the migrations (004 included) and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("admin API: system (operators, settings, change log, logins)", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { mailer } = await import("../src/mail.js");
  const inbox = [];
  t.mock.method(mailer, "send", async (message) => inbox.push(message));
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;

  const call = async (route, { token, body, method = body ? "POST" : "GET" } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
  const login = async (matricule, password) => (await call("/auth/login", { body: { matricule, password } })).data?.token;
  const lastLink = () => /#token=([\w-]+)/.exec(inbox.at(-1).text)[1];
  const stamp = String(Date.now()).slice(-8);

  const admin = await login("100000000001", "admin1234");
  const student = await login("202131012345", "demo1234");
  assert.ok(admin && student, "the seed accounts sign in");

  // Whatever a test changes, the database goes back to the platform defaults.
  const DEFAULTS = { registrationOpen: true, instantSessions: true, maxSeats: 200, maintenanceMode: false, maintenanceMessage: "" };
  after(async () => {
    await call("/admin/settings", { token: admin, method: "PATCH", body: DEFAULTS });
    server.close();
    await pool.end();
  });

  await t.test("students and signed-out visitors can't reach the system pages", async () => {
    for (const route of ["/admin/changelog", "/admin/operators", "/admin/settings", "/admin/logins"]) {
      assert.equal((await call(route)).status, 401);
      assert.equal((await call(route, { token: student })).status, 403);
    }
  });

  await t.test("the seeded admin is a super admin", async () => {
    const { data } = await call("/admin/operators", { token: admin });
    const me = data.items.find((o) => o.id === data.me);
    assert.equal(me.role, "super_admin");
    assert.equal(me.status, "active");
    assert.ok(me.lastActiveAt);
  });

  /* ───────────── settings ───────────── */

  await t.test("settings: defaults, validation, one log entry per save", async () => {
    const { data } = await call("/admin/settings", { token: admin });
    assert.equal(data.values.registrationOpen, true);
    assert.deepEqual(data.values.acceptedDocuments, ["student_card", "enrollment_certificate"]);

    const bad = async (body, field) => {
      const r = await call("/admin/settings", { token: admin, method: "PATCH", body });
      assert.equal(r.status, 422, JSON.stringify(body));
      assert.equal(r.data.code, "INVALID_SETTING");
      assert.equal(r.data.field, field);
    };
    await bad({ maxSeats: 0 }, "maxSeats");
    await bad({ maxSeats: 10.5 }, "maxSeats");
    await bad({ nope: true }, "nope");
    await bad({ acceptedDocuments: [] }, "acceptedDocuments");
    await bad({ supportEmail: "not an email" }, "supportEmail");
    await bad({ maintenanceMode: true }, "maintenanceMessage");

    const saved = await call("/admin/settings", { token: admin, method: "PATCH", body: { maxSeats: 30, instantSessions: false, registrationOpen: true } });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.values.maxSeats, 30);
    assert.equal(saved.data.updatedBy, "Admin Tanawar");

    const log = (await call("/admin/changelog?category=settings&pageSize=1", { token: admin })).data.items[0];
    assert.equal(log.action, "settings_updated");
    // registrationOpen was sent but did not change: it is not listed.
    assert.deepEqual(log.changes.map((c) => [c.field, c.from, c.to]), [
      ["instantSessions", "On", "Off"],
      ["maxSeats", "200 seats", "30 seats"],
    ]);
  });

  await t.test("settings are applied: session caps and instant sessions", async () => {
    const instant = await call("/sessions", { token: student, body: { type: "instant", seats: 5 } });
    assert.equal(instant.status, 403);
    assert.equal(instant.data.code, "INSTANT_SESSIONS_DISABLED");
    const seats = await call("/sessions", { token: student, body: { type: "scheduled", seats: 31 } });
    assert.equal(seats.status, 422);
    assert.ok(seats.data.fields.seats);
    await call("/admin/settings", { token: admin, method: "PATCH", body: { maxSeats: 200, instantSessions: true } });
  });

  await t.test("settings are applied: closed registrations and maintenance mode", async () => {
    await call("/admin/settings", { token: admin, method: "PATCH", body: { registrationOpen: false } });
    const reg = await call("/auth/register", { body: {} });
    assert.equal(reg.data.code, "REGISTRATION_CLOSED");
    assert.equal((await call("/platform/status")).data.registrationOpen, false);

    await call("/admin/settings", { token: admin, method: "PATCH", body: { registrationOpen: true, maintenanceMode: true, maintenanceMessage: "Back at noon." } });
    const blocked = await call("/auth/me", { token: student });
    assert.equal(blocked.status, 503);
    assert.equal(blocked.data.maintenanceMessage, "Back at noon.");
    assert.equal((await call("/auth/me", { token: admin })).status, 200, "operators keep access");
    assert.ok(await login("100000000001", "admin1234"), "operators can still sign in");
    assert.equal((await call("/platform/status")).data.maintenanceMessage, "Back at noon.");

    await call("/admin/settings", { token: admin, method: "PATCH", body: { maintenanceMode: false } });
    assert.equal((await call("/auth/me", { token: student })).status, 200);
  });

  /* ───────────── operators ───────────── */

  const modEmail = `mod${stamp}@example.com`;
  let mod; // { id, token, matricule }

  await t.test("invite a moderator, who accepts and signs in", async () => {
    const invite = await call("/admin/operators", { token: admin, body: { fullName: "Mona Moderator", email: modEmail, role: "moderator" } });
    assert.equal(invite.status, 201);
    assert.equal(invite.data.status, "invited");
    assert.equal(inbox.at(-1).to, modEmail);
    const token = lastLink();

    const again = await call("/admin/operators", { token: admin, body: { fullName: "Mona Moderator", email: modEmail, role: "admin" } });
    assert.equal(again.data.code, "EMAIL_TAKEN");
    const taken = await call("/admin/operators", { token: admin, body: { fullName: "Admin Again", email: "admin@tanawar.dev", role: "admin" } });
    assert.equal(taken.data.code, "EMAIL_TAKEN");
    assert.equal((await call("/admin/operators", { token: admin, body: { fullName: "X", email: "x", role: "boss" } })).status, 422);

    assert.equal((await call("/operator-invitations/check", { body: { token } })).data.role, "moderator");
    assert.equal((await call("/operator-invitations/check", { body: { token: "wrong" } })).status, 404);
    assert.equal((await call("/operator-invitations/accept", { body: { token, password: "short" } })).status, 422);

    const accepted = await call("/operator-invitations/accept", { body: { token, password: "moderat0r!" } });
    assert.equal(accepted.status, 201);
    assert.equal(accepted.data.user.role, "admin");
    assert.match(accepted.data.matricule, /^10\d{10}$/);
    assert.equal((await call("/operator-invitations/accept", { body: { token, password: "moderat0r!" } })).status, 404, "single use");

    mod = { id: accepted.data.user.id, matricule: accepted.data.matricule, token: await login(accepted.data.matricule, "moderat0r!") };
    const { data } = await call("/admin/operators", { token: admin });
    const row = data.items.find((o) => o.id === mod.id);
    assert.equal(row.role, "moderator");
    assert.equal(row.invitedBy, "Admin Tanawar");
  });

  await t.test("a moderator's role is enforced on every /admin route", async () => {
    const as = (route, opts) => call(route, { token: mod.token, ...opts });
    assert.equal((await as("/admin/changelog")).status, 200);
    assert.equal((await as("/admin/operators")).data.me, mod.id);
    assert.equal((await as("/admin/settings")).status, 200);
    assert.equal((await as("/admin/students")).status, 200, "can look students up");
    assert.equal((await as("/admin/sessions")).status, 200);
    // …but no account actions, registrations, operators, settings or sign-ins.
    assert.equal((await as("/admin/students", { body: { fullName: "A B", matricule: "123456789", email: "a@b.cd" } })).status, 403);
    assert.equal((await as("/admin/registrations/1/approve", { method: "POST" })).status, 403);
    assert.equal((await as("/admin/registrations/1/document")).status, 403);
    assert.equal((await as("/admin/settings", { method: "PATCH", body: { maxSeats: 10 } })).status, 403);
    assert.equal((await as("/admin/operators", { body: { fullName: "New One", email: "n@o.pe", role: "admin" } })).status, 403);
    assert.equal((await as(`/admin/operators/${mod.id}`, { method: "PATCH", body: { role: "super_admin" } })).status, 403);
    assert.equal((await as("/admin/logins")).status, 403);
  });

  await t.test("role change, self-action, suspend, reactivate", async () => {
    const promoted = await call(`/admin/operators/${mod.id}`, { token: admin, method: "PATCH", body: { role: "admin" } });
    assert.equal(promoted.data.role, "admin");
    assert.equal((await call("/admin/students", { token: mod.token, body: {} })).status, 422, "now allowed: fails on validation only");

    const { data } = await call("/admin/operators", { token: admin });
    const self = await call(`/admin/operators/${data.me}`, { token: admin, method: "PATCH", body: { role: "moderator" } });
    assert.equal(self.data.code, "SELF_ACTION");

    assert.equal((await call(`/admin/operators/${mod.id}/suspend`, { token: admin, body: { reason: "short" } })).status, 422);
    assert.equal((await call(`/admin/operators/${mod.id}/suspend`, { token: admin, body: { reason: "Shared their password." } })).status, 204);
    assert.equal((await call("/admin/changelog", { token: mod.token })).data.code, "ACCOUNT_SUSPENDED", "their token stops at once");
    const listed = (await call("/admin/operators", { token: admin })).data.items.find((o) => o.id === mod.id);
    assert.equal(listed.status, "suspended");
    assert.equal(listed.statusReason, "Shared their password.");
    assert.equal((await call(`/admin/operators/${mod.id}/suspend`, { token: admin, body: { reason: "Shared their password." } })).data.code, "INVALID_TRANSITION");

    assert.equal((await call(`/admin/operators/${mod.id}/reactivate`, { token: admin, method: "POST" })).status, 204);
    mod.token = await login(mod.matricule, "moderat0r!");
    assert.ok(mod.token);
    assert.equal((await call(`/admin/operators/${mod.id}/reactivate`, { token: admin, method: "POST" })).data.code, "INVALID_TRANSITION");
  });

  await t.test("resend invalidates the previous link; revoke and remove", async () => {
    const email = `inv${stamp}@example.com`;
    const { data: op } = await call("/admin/operators", { token: admin, body: { fullName: "Ivan Invited", email, role: "admin" } });
    const first = lastLink();
    assert.equal((await call(`/admin/operators/${op.id}/resend-invite`, { token: admin, method: "POST" })).status, 204);
    assert.equal((await call("/operator-invitations/check", { body: { token: first } })).status, 404);
    const second = lastLink();
    assert.equal((await call("/operator-invitations/check", { body: { token: second } })).status, 200);

    assert.equal((await call(`/admin/operators/${op.id}`, { token: admin, method: "DELETE" })).status, 204);
    assert.equal((await call("/operator-invitations/check", { body: { token: second } })).status, 404);
    assert.equal((await call(`/admin/operators/${op.id}`, { token: admin, method: "DELETE" })).status, 404);

    assert.equal((await call(`/admin/operators/${mod.id}`, { token: admin, method: "DELETE" })).status, 204);
    assert.equal((await call("/admin/changelog", { token: mod.token })).status, 401);
    assert.equal(await login(mod.matricule, "moderat0r!"), undefined);
    assert.ok(!(await call("/admin/operators", { token: admin })).data.items.some((o) => o.id === mod.id));
  });

  /* ───────────── change log ───────────── */

  await t.test("change log: filters, paging, read-only", async () => {
    const get = async (qs) => (await call(`/admin/changelog?${qs}`, { token: admin })).data;
    const operators = await get("category=operators&period=1&pageSize=100");
    const actions = operators.items.map((e) => e.action);
    for (const a of ["operator_invited", "invitation_accepted", "operator_role_changed", "operator_suspended",
                     "operator_reactivated", "invitation_resent", "invitation_revoked", "operator_removed"]) {
      assert.ok(actions.includes(a), a);
    }
    assert.ok(operators.items.every((e) => e.category === "operators"));
    // The removed operator's own entry still carries their name.
    assert.ok(operators.items.some((e) => e.action === "invitation_accepted" && e.actor.name === "Mona Moderator"));

    const role = operators.items.find((e) => e.action === "operator_role_changed");
    assert.deepEqual(role.changes[0], { field: "role", label: "Role", from: "Moderator", to: "Administrator" });

    const byText = await get("q=maintenance%20mode");
    assert.ok(byText.items.length > 0 && byText.items.every((e) => e.action === "settings_updated"));

    const adminId = operators.facets.actors.find((a) => a.name === "Admin Tanawar").id;
    const mine = await get(`actor=${adminId}&pageSize=5`);
    assert.ok(mine.items.every((e) => e.actor.id === adminId));

    // Registration reviews done by the seed appear too (from verification_submissions).
    assert.ok((await get("category=students")).items.some((e) => e.action === "verification_approved"));

    const one = await get("pageSize=1&page=2");
    assert.equal(one.items.length, 1);
    assert.ok(one.total > 1);

    assert.equal((await call("/admin/changelog?category=nope", { token: admin })).status, 400);
    assert.equal((await call("/admin/changelog?period=3", { token: admin })).status, 400);
    assert.equal((await call("/admin/changelog?actor=123", { token: admin })).status, 400);
    assert.equal((await call("/admin/changelog/1", { token: admin, method: "DELETE" })).status, 404);
  });

  /* ───────────── sign-ins ───────────── */

  await t.test("logins: filter and force sign-out", async () => {
    const list = (await call("/admin/logins?q=202131012345&status=active", { token: admin })).data;
    assert.ok(list.total >= 1);
    assert.ok(list.items.every((l) => l.user.matricule === "202131012345" && l.status === "active"));
    assert.equal((await call("/admin/logins?status=bogus", { token: admin })).status, 400);

    const mineList = (await call("/admin/logins?role=operator&q=100000000001", { token: admin })).data;
    const current = mineList.items.find((l) => l.current);
    assert.ok(current);
    assert.equal((await call(`/admin/logins/${current.id}`, { token: admin, method: "DELETE" })).data.code, "SELF_ACTION");

    const target = list.items[0];
    assert.equal((await call(`/admin/logins/${target.id}`, { token: admin, method: "DELETE" })).status, 204);
    assert.equal((await call(`/admin/logins/${target.id}`, { token: admin, method: "DELETE" })).data.code, "INVALID_TRANSITION");

    const fresh = await login("202131012345", "demo1234");
    const all = await call("/admin/logins/sign-out-all", { token: admin, body: { userId: target.user.id } });
    assert.ok(all.data.signedOut >= 1);
    assert.equal((await call("/auth/me", { token: fresh })).status, 401);

    const log = (await call("/admin/changelog?category=students&pageSize=1", { token: admin })).data.items[0];
    assert.equal(log.action, "login_revoked");
  });
});
