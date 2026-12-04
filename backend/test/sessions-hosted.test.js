/**
 * End-to-end tests for GET /students/me/hosted-sessions (the profile's "Hosted sessions" tabs).
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("students API: hosted sessions", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  after(async () => {
    server.close();
    await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [created]);
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (route === "/sessions" && res.status === 201) created.push(data.id);
    return { status: res.status, data };
  };
  const login = async (matricule) => (await call("/auth/login", { method: "POST", body: { matricule, password: "demo1234" } })).data.token;

  // Host: Lina. Days 160+ so they never overlap with the sessions of the other test files.
  const host = await login("202131012347");
  const sara = await login("202131012345");
  let day = 160;
  const newSession = async (overrides = {}) =>
    (
      await call("/sessions", {
        method: "POST",
        token: host,
        body: {
          type: "scheduled",
          title: "Hosted test session",
          description: "Checking the profile list.",
          module: "Algorithmique avancée",
          level: "L2",
          seats: 4,
          duration: 60,
          startsAt: new Date(Date.now() + day++ * 24 * 3600_000).toISOString(),
          mode: "online",
          meetingLink: "https://meet.google.com/abc-defg-hij",
          visibility: "public",
          ...overrides,
        },
      })
    ).data;
  const hosted = async (token) => {
    const res = await call("/students/me/hosted-sessions", { token });
    assert.equal(res.status, 200);
    return res.data;
  };
  const find = async (token, id) => (await hosted(token)).find((s) => s.id === id);
  // Moves a session into the past (minutes ago / days ago), as if it had already started or taken place.
  const moveTo = (id, startMsAgo, durationMin = 60) => {
    const start = new Date(Date.now() - startMsAgo);
    return pool.query("update study_sessions set starts_at = $2, ends_at = $3 where public_id = $1", [
      id, start, new Date(start.getTime() + durationMin * 60_000),
    ]);
  };

  await t.test("needs a signed-in student", async () => {
    assert.equal((await call("/students/me/hosted-sessions")).status, 401);
  });

  await t.test("a future session is scheduled, with its seats booked", async () => {
    const s = await newSession();
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: sara })).status, 204);
    const row = await find(host, s.id);
    assert.equal(row.status, "scheduled");
    assert.equal(row.booked, 1);
    assert.equal(row.seats, 4);
    assert.equal(row.durationMin, 60);
    assert.equal(row.module, "Algorithmique avancée");
    assert.equal(row.awaitingApproval, false);
    assert.equal(await find(sara, s.id), undefined); // only the host's own sessions
  });

  await t.test("running now is live, over is completed, deleted is cancelled", async () => {
    const live = await newSession();
    await moveTo(live.id, 10 * 60_000); // started 10 minutes ago, ends in 50
    assert.equal((await find(host, live.id)).status, "live");

    const past = await newSession();
    await moveTo(past.id, 400 * 24 * 3600_000);
    assert.equal((await find(host, past.id)).status, "completed");

    const gone = await newSession();
    assert.equal((await call(`/sessions/${gone.id}`, { method: "DELETE", token: host })).status, 204);
    assert.equal((await find(host, gone.id)).status, "cancelled");
  });

  await t.test("upcoming first (soonest first), then past ones (latest first)", async () => {
    const list = await hosted(host);
    const upcoming = list.filter((s) => ["live", "scheduled"].includes(s.status));
    const past = list.filter((s) => !["live", "scheduled"].includes(s.status));
    assert.deepEqual(list, [...upcoming, ...past]);
    const starts = (l) => l.map((s) => new Date(s.startsAt).getTime());
    assert.deepEqual(starts(upcoming), [...starts(upcoming)].sort((a, b) => a - b));
    assert.deepEqual(starts(past), [...starts(past)].sort((a, b) => b - a));
  });
});
