/**
 * End-to-end tests for what the host of a session can do: edit it, delete (cancel) it, see and remove participants.
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("sessions API: host actions", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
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
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (route === "/sessions" && res.status === 201) created.push(data.id);
    return { status: res.status, data };
  };
  const login = async (matricule) => (await call("/auth/login", { method: "POST", body: { matricule, password: "demo1234" } })).data.token;
  const userIds = async (matricule) =>
    (await pool.query("select id, public_id from users where matricule = $1", [matricule])).rows[0];
  // Joining is not an API route yet (task 3), so participants are added with the database function.
  const join = async (sessionPublicId, matricule) =>
    pool.query(
      "select join_session((select id from study_sessions where public_id = $1), $2)",
      [sessionPublicId, (await userIds(matricule)).id],
    );

  // Host: 202131012346. Participants: 202131012345 and 202131012347 (all approved in seed.sql).
  // Times are days ahead so they never overlap with the sessions created by sessions.test.js.
  const host = await login("202131012346");
  const sara = await login("202131012345");
  const days = (n) => new Date(Date.now() + n * 24 * 3600_000).toISOString();
  const newSession = async (overrides = {}) =>
    (
      await call("/sessions", {
        method: "POST",
        token: host,
        body: {
          type: "scheduled",
          title: "Networks revision",
          description: "TCP/IP, routing and subnetting.",
          module: "Algorithmique avancée",
          level: "L2",
          seats: 3,
          duration: 60,
          startsAt: days(5),
          mode: "online",
          meetingLink: "https://meet.google.com/abc-defg-hij",
          visibility: "public",
          ...overrides,
        },
      })
    ).data;

  const session = await newSession();
  await join(session.id, "202131012345");
  await join(session.id, "202131012347");
  const saraIds = await userIds("202131012345");

  await t.test("only the host can edit, delete or manage participants", async () => {
    const route = `/sessions/${session.id}`;
    assert.equal((await call(route, { method: "PATCH", body: { title: "Hacked" } })).status, 401);
    for (const [method, path] of [["PATCH", route], ["DELETE", route], ["GET", `${route}/participants`], ["DELETE", `${route}/participants/${saraIds.public_id}`]]) {
      const { status, data } = await call(path, { method, token: sara, body: method === "PATCH" ? { title: "Hacked" } : undefined });
      assert.equal(status, 403, `${method} ${path}`);
      assert.equal(data.code, "NOT_SESSION_HOST");
    }
    assert.equal((await call("/sessions/not-a-uuid", { method: "PATCH", token: host, body: {} })).status, 404);
    assert.equal((await call("/sessions/00000000-0000-0000-0000-000000000000", { method: "DELETE", token: host })).status, 404);
  });

  await t.test("the host sees who joined", async () => {
    const { status, data } = await call(`/sessions/${session.id}/participants`, { token: host });
    assert.equal(status, 200);
    assert.equal(data.length, 2);
    assert.ok(data.some((p) => p.id === saraIds.public_id));
    assert.ok(data.every((p) => p.name && p.joinedAt));
    assert.equal(data.find((p) => p.id === saraIds.public_id).level, "L3"); // shown next to the name
  });

  await t.test("the host edits fields; the others keep their value", async () => {
    const newStart = days(6);
    const { status, data } = await call(`/sessions/${session.id}`, {
      method: "PATCH",
      token: host,
      body: { title: "  Networks:   final revision ", seats: 5, startsAt: newStart, duration: 90, mode: "onsite", location: "Amphi A" },
    });
    assert.equal(status, 200);
    assert.equal(data.title, "Networks: final revision");
    assert.equal(data.seats, 5);
    assert.equal(data.startsAt, newStart);
    assert.equal(data.durationMin, 90);
    assert.equal(data.mode, "onsite");
    assert.equal(data.location, "Amphi A");
    assert.equal(data.meetingLink, null);
    assert.equal(data.description, "TCP/IP, routing and subnetting.");
    assert.equal(data.joined, 2);
    assert.equal(data.myStatus, "host");
  });

  await t.test("wrong edits get one message each", async () => {
    const { status, data } = await call(`/sessions/${session.id}`, {
      method: "PATCH",
      token: host,
      body: { title: "x", seats: 1, startsAt: "2020-01-01T10:00:00Z", visibility: "secret", mode: "online", meetingLink: "ftp://x" },
    });
    assert.equal(status, 422);
    assert.deepEqual(Object.keys(data.fields).sort(), ["meetingLink", "startsAt", "title", "visibility"]);

    // Seats below the participants already in: checked once the other fields are fine.
    const seats = await call(`/sessions/${session.id}`, { method: "PATCH", token: host, body: { seats: 1 } });
    assert.equal(seats.status, 422);
    assert.match(seats.data.fields.seats, /2 students already joined/);
  });

  await t.test("the host removes a participant, who frees a seat", async () => {
    const route = `/sessions/${session.id}/participants/${saraIds.public_id}`;
    assert.equal((await call(route, { method: "DELETE", token: host })).status, 204);
    const again = await call(route, { method: "DELETE", token: host });
    assert.equal(again.status, 404);
    assert.equal(again.data.code, "PARTICIPANT_NOT_FOUND");
    const { data } = await call(`/sessions/${session.id}/participants`, { token: host });
    assert.equal(data.length, 1);
  });

  await t.test("a private session with pending requests cannot become public", async () => {
    const priv = await newSession({ startsAt: days(8), visibility: "private" });
    await pool.query(
      "select request_to_join((select id from study_sessions where public_id = $1), $2)",
      [priv.id, saraIds.id],
    );
    const { status, data } = await call(`/sessions/${priv.id}`, { method: "PATCH", token: host, body: { visibility: "public" } });
    assert.equal(status, 409);
    assert.equal(data.code, "PENDING_JOIN_REQUESTS");
  });

  await t.test("moving a session onto another of the host's sessions is refused", async () => {
    const other = await newSession({ startsAt: days(10) });
    const { status, data } = await call(`/sessions/${other.id}`, { method: "PATCH", token: host, body: { startsAt: days(6) } });
    assert.equal(status, 409);
    assert.equal(data.code, "SESSION_OVERLAP");
  });

  await t.test("deleting cancels the session, notifies participants, and it can't be changed after", async () => {
    assert.equal((await call(`/sessions/${session.id}`, { method: "DELETE", token: host })).status, 204);
    const { rows } = await pool.query(
      `select s.status, s.cancelled_at, (select count(*)::int from notifications n
                                         where n.session_id = s.id and n.type = 'session_cancelled') as notified
         from study_sessions s where s.public_id = $1`,
      [session.id],
    );
    assert.equal(rows[0].status, "cancelled");
    assert.ok(rows[0].cancelled_at);
    assert.equal(rows[0].notified, 1); // the one participant left

    for (const [method, body] of [["DELETE"], ["PATCH", { title: "Back again" }]]) {
      const res = await call(`/sessions/${session.id}`, { method, body, token: host });
      assert.equal(res.status, 409);
      assert.equal(res.data.code, "SESSION_IS_CLOSED");
    }
    // The host can still look at who was in it.
    assert.equal((await call(`/sessions/${session.id}/participants`, { token: host })).status, 200);
  });
});
