/**
 * An admin manages sessions directly: creates one, edits any, deletes (cancels) it, takes students out. No approval step.
 * Same setup as sessions-manage.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("admin session management", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  after(async () => {
    server.close();
    await pool.query("update platform_settings set require_session_approval = false");
    await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [created]);
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    const data = res.status === 204 ? null : await res.json();
    if (route === "/admin/sessions" && method === "POST" && res.status === 201) created.push(data.id);
    if (route === "/sessions" && method === "POST" && res.status === 201) created.push(data.id);
    return { status: res.status, data };
  };
  const login = async (matricule, password = "demo1234") =>
    (await call("/auth/login", { method: "POST", body: { matricule, password } })).data.token;
  const admin = await login("100000000001", "admin1234");
  const sara = await login("202131012345");
  const lina = await login("202131012347");

  let day = 90;
  const body = (overrides = {}) => ({
    type: "scheduled", title: "Admin revision", description: "Run by the admin.", module: "Bases de données", level: "L3",
    seats: 5, duration: 60, startsAt: new Date(Date.now() + day++ * 24 * 3600_000).toISOString(),
    mode: "online", meetingLink: "https://meet.google.com/abc-defg-hij", location: null, visibility: "public", ...overrides,
  });

  await t.test("only admins", async () => {
    assert.equal((await call("/admin/sessions", { method: "POST", token: sara, body: body() })).status, 403);
  });

  await t.test("an admin creates a published session, even while approval is required", async () => {
    await pool.query("update platform_settings set require_session_approval = true");
    const { status, data } = await call("/admin/sessions", { method: "POST", token: admin, body: body() });
    assert.equal(status, 201);
    assert.equal(data.status, "approved");
    const asStudent = (await call("/sessions", { token: sara })).data.find((s) => s.id === data.id);
    assert.ok(asStudent, "every student sees an admin's session");
    await pool.query("update platform_settings set require_session_approval = false");
    assert.equal((await call("/admin/sessions", { method: "POST", token: admin, body: body({ title: "x" }) })).status, 422);
  });

  await t.test("edit, take a student out, delete", async () => {
    const mine = (await call("/sessions", { method: "POST", token: lina, body: body({ title: "Lina's session" }) })).data;
    assert.equal((await call(`/sessions/${mine.id}/join`, { method: "POST", token: sara })).status, 204);

    const edited = await call(`/admin/sessions/${mine.id}`, { method: "PATCH", token: admin, body: { title: "Renamed by admin", seats: 8 } });
    assert.equal(edited.status, 200);
    assert.deepEqual([edited.data.title, edited.data.seats, edited.data.status], ["Renamed by admin", 8, "approved"]);
    assert.equal((await call(`/admin/sessions/${mine.id}`, { method: "PATCH", token: admin, body: { seats: 0 } })).status, 422);

    const detail = (await call(`/admin/sessions/${mine.id}`, { token: admin })).data;
    assert.equal(detail.participants.length, 1);
    assert.equal((await call(`/admin/sessions/${mine.id}/participants/${detail.participants[0].id}`, { method: "DELETE", token: admin })).status, 204);
    assert.equal((await call(`/admin/sessions/${mine.id}/participants/${detail.participants[0].id}`, { method: "DELETE", token: admin })).status, 404);

    assert.equal((await call(`/admin/sessions/${mine.id}/cancel`, { method: "POST", token: admin, body: { reason: "short" } })).status, 422);
    assert.equal((await call(`/admin/sessions/${mine.id}/cancel`, { method: "POST", token: admin, body: { reason: "Room is unavailable that day" } })).status, 204);
    assert.equal((await call(`/admin/sessions/${mine.id}/cancel`, { method: "POST", token: admin, body: { reason: "Room is unavailable that day" } })).status, 409);
    const after = (await call(`/admin/sessions/${mine.id}`, { token: admin })).data;
    assert.equal(after.status, "cancelled");
    assert.equal(after.statusReason, "Room is unavailable that day");
    assert.equal((await call(`/admin/sessions/${mine.id}`, { method: "PATCH", token: admin, body: { title: "Too late" } })).status, 409);
  });
});
