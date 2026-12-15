/**
 * End-to-end tests for creating sessions, against a real database that has the migrations and seed.sql applied.
 * They create sessions, so use a throwaway database:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("sessions API: create", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  after(async () => {
    server.close();
    // Remove what this run created, so the tests can run again on the same database.
    await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [created]);
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (route === "/sessions" && res.status === 201) created.push(data.id);
    return { status: res.status, data };
  };
  const login = async (matricule) => (await call("/auth/login", { method: "POST", body: { matricule, password: "demo1234" } })).data.token;

  const sara = await login("202131012345"); // approved student
  const omar = await login("202131012348"); // still pending verification
  const inOneDay = new Date(Date.now() + 24 * 3600_000).toISOString();
  const valid = {
    type: "scheduled",
    title: "Graphs revision",
    description: "BFS, DFS and shortest paths.",
    module: "Algorithmique avancée",
    level: "L2",
    seats: 10,
    duration: 90,
    startsAt: inOneDay,
    mode: "online",
    meetingLink: "https://meet.google.com/abc-defg-hij",
    location: null,
    visibility: "private",
  };

  await t.test("needs a signed-in, approved student", async () => {
    assert.equal((await call("/sessions", { method: "POST", body: valid })).status, 401);
    const pending = await call("/sessions", { method: "POST", body: valid, token: omar });
    assert.equal(pending.status, 403);
    assert.equal(pending.data.code, "VERIFICATION_PENDING");
  });

  await t.test("scheduled session: the creator is the host, fields are saved, status comes from the server", async () => {
    const { status, data } = await call("/sessions", { method: "POST", body: { ...valid, status: "approved" }, token: sara });
    assert.equal(status, 201);
    assert.match(data.id, /^[0-9a-f-]{36}$/);
    assert.equal(data.myStatus, "host");
    assert.equal(data.visibility, "private");
    assert.equal(data.seats, 10);
    assert.equal(data.joined, 0);
    assert.equal(data.durationMin, 90);
    assert.equal(data.startsAt, inOneDay);
    assert.equal(data.module, "Algorithmique avancée");
    // The body's "status" is ignored. With require_session_approval off (the default) it is published at once.
    assert.equal(data.status, "approved");
  });

  await t.test("instant session starts now and is approved", async () => {
    const { status, data } = await call("/sessions", {
      method: "POST",
      token: sara,
      body: { ...valid, type: "instant", startsAt: undefined, duration: 30, mode: "onsite", meetingLink: null, location: "Amphi A", visibility: "public" },
    });
    assert.equal(status, 201);
    assert.equal(data.status, "active");
    assert.equal(data.location, "Amphi A");
    assert.equal(data.meetingLink, null);
    assert.ok(Math.abs(new Date(data.startsAt) - Date.now()) < 60_000);
  });

  await t.test("a host cannot run two sessions at the same time", async () => {
    const { status, data } = await call("/sessions", { method: "POST", body: valid, token: sara });
    assert.equal(status, 409);
    assert.equal(data.code, "SESSION_OVERLAP");
  });

  await t.test("wrong fields get one message each", async () => {
    const { status, data } = await call("/sessions", {
      method: "POST",
      token: sara,
      body: { ...valid, title: "x", seats: 0, duration: 5, startsAt: "2020-01-01T10:00:00Z", meetingLink: "ftp://x", visibility: "secret" },
    });
    assert.equal(status, 422);
    assert.deepEqual(Object.keys(data.fields).sort(), ["duration", "meetingLink", "seats", "startsAt", "title", "visibility"]);
  });

  await t.test("module must be taught at the chosen level, location must exist", async () => {
    const later = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
    const { status, data } = await call("/sessions", {
      method: "POST",
      token: sara,
      body: { ...valid, startsAt: later, level: "L1", mode: "onsite", meetingLink: null, location: "Nowhere" },
    });
    assert.equal(status, 422);
    assert.deepEqual(Object.keys(data.fields).sort(), ["location", "module"]);
  });
});
