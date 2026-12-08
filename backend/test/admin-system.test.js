/**
 * Admin "System" end to end: platform settings (and that they are applied, logged in the change log) and sign-ins with
 * forced sign-out (src/system/). Operators, invitations and the change log itself: operators.test.js.
 * Needs a throwaway database with the migrations (007 included) and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("admin API: system (platform settings, logins)", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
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

  const admin = await login("100000000001", "admin1234");
  const student = await login("202131012345", "demo1234");
  assert.ok(admin && student, "the seed accounts sign in");

  // Whatever a test changes, the database goes back to the platform defaults.
  const DEFAULTS = {
    registrationOpen: true, instantSessions: true, maxSeats: 200, maintenanceMode: false, maintenanceMessage: "",
    acceptedDocuments: ["student_card", "enrollment_certificate"], maxDocumentMb: 5,
  };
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
    // Maintenance needs a message: start from an empty one, whatever an earlier run left.
    await call("/admin/settings", { token: admin, method: "PATCH", body: { maintenanceMessage: "" } });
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

  await t.test("settings are applied: accepted documents and document size at sign-up", async () => {
    const matricule = String(Date.now()).slice(-12);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const register = async (documentType, file = png) => {
      const body = new FormData();
      const values = { method: "email", email: `docs${matricule}@tanawar.dev`, password: "secret123", fullName: "Docs Student", matricule, documentType };
      for (const [key, value] of Object.entries(values)) body.append(key, value);
      body.append("document", new Blob([file]), "card.png");
      const res = await fetch(`${base}/auth/register`, { method: "POST", body });
      return { status: res.status, data: await res.json() };
    };
    await call("/admin/settings", { token: admin, method: "PATCH", body: { acceptedDocuments: ["student_card"], maxDocumentMb: 1 } });
    const status = (await call("/platform/status")).data;
    assert.deepEqual([status.acceptedDocuments, status.maxDocumentMb], [["student_card"], 1]);
    assert.equal(typeof status.maxResourceMb, "number");

    const wrongType = await register("enrollment_certificate");
    assert.equal(wrongType.status, 422);
    assert.ok(wrongType.data.fields.documentType);
    const big = Buffer.concat([png, Buffer.alloc(1024 * 1024 + 10)]);
    const tooBig = await register("student_card", big);
    assert.equal(tooBig.status, 413);
    assert.ok(tooBig.data.fields.document);
    assert.equal((await pool.query("select count(*)::int as n from users where matricule = $1", [matricule])).rows[0].n, 0, "nothing was created");
    await call("/admin/settings", { token: admin, method: "PATCH", body: { acceptedDocuments: DEFAULTS.acceptedDocuments, maxDocumentMb: 5 } });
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
