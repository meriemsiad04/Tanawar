/**
 * End-to-end tests for joining sessions: public ones at once, private ones through a join request the host answers.
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("sessions API: joining", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  after(async () => {
    server.close();
    // Remove what this run created (members, requests and notifications go with the sessions).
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
  const notifications = async (sessionPublicId, type) =>
    Number(
      (
        await pool.query(
          `select count(*) from notifications n join study_sessions s on s.id = n.session_id where s.public_id = $1 and n.type = $2`,
          [sessionPublicId, type],
        )
      ).rows[0].count,
    );

  // Host: 202131012347 (Lina). Students: 202131012345 (Sara) and 202131012346 (Yacine). 202131012348 (Omar) is not approved.
  // Times are weeks ahead so they never overlap with the sessions of the other test files.
  const host = await login("202131012347");
  const sara = await login("202131012345");
  const yacine = await login("202131012346");
  const omar = await login("202131012348");
  let day = 20;
  const newSession = async (overrides = {}) =>
    (
      await call("/sessions", {
        method: "POST",
        token: host,
        body: {
          type: "scheduled",
          title: "Graphs revision",
          description: "BFS, DFS and Dijkstra.",
          module: "Algorithmique avancée",
          level: "L2",
          seats: 3,
          duration: 60,
          startsAt: new Date(Date.now() + day++ * 24 * 3600_000).toISOString(),
          mode: "online",
          meetingLink: "https://meet.google.com/abc-defg-hij",
          visibility: "public",
          ...overrides,
        },
      })
    ).data;
  const participants = async (id) => (await call(`/sessions/${id}/participants`, { token: host })).data;
  const requests = async () => (await call("/sessions/join-requests", { token: host })).data;

  await t.test("a public session is joined at once", async () => {
    const s = await newSession();
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: sara })).status, 204);
    assert.equal((await participants(s.id)).length, 1);

    const again = await call(`/sessions/${s.id}/join`, { method: "POST", token: sara });
    assert.equal(again.status, 409);
    assert.equal(again.data.code, "ALREADY_JOINED");
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: host })).data.code, "HOST_CANNOT_JOIN");
    assert.equal((await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: yacine })).data.code, "SESSION_IS_PUBLIC");
  });

  await t.test("who can't join", async () => {
    const s = await newSession();
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST" })).status, 401);
    const pending = await call(`/sessions/${s.id}/join`, { method: "POST", token: omar });
    assert.equal(pending.status, 403);
    assert.equal(pending.data.code, "VERIFICATION_PENDING");
    assert.equal((await call("/sessions/00000000-0000-0000-0000-000000000000/join", { method: "POST", token: sara })).status, 404);
    assert.equal((await call("/sessions/nope/join", { method: "POST", token: sara })).status, 404);
  });

  await t.test("a full session refuses more students; leaving frees the seat", async () => {
    const s = await newSession({ seats: 1 });
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: sara })).status, 204);
    const full = await call(`/sessions/${s.id}/join`, { method: "POST", token: yacine });
    assert.equal(full.status, 409);
    assert.equal(full.data.code, "SESSION_FULL");
    assert.equal(full.data.message, "This session is full.");

    assert.equal((await call(`/sessions/${s.id}/leave`, { method: "POST", token: sara })).status, 204);
    assert.equal((await call(`/sessions/${s.id}/leave`, { method: "POST", token: sara })).status, 204); // twice is fine
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: yacine })).status, 204);
    assert.equal((await call(`/sessions/${s.id}/leave`, { method: "POST", token: host })).data.code, "HOST_CANNOT_LEAVE");
  });

  await t.test("a private session needs a join request; the student can cancel it", async () => {
    const s = await newSession({ visibility: "private" });
    const direct = await call(`/sessions/${s.id}/join`, { method: "POST", token: sara });
    assert.equal(direct.status, 403);
    assert.equal(direct.data.code, "SESSION_IS_PRIVATE");

    const tooLong = await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: sara, body: { message: "x".repeat(501) } });
    assert.equal(tooLong.status, 422);
    assert.ok(tooLong.data.fields.message);

    const route = `/sessions/${s.id}/join-requests`;
    assert.equal((await call(route, { method: "POST", token: sara, body: { message: "  I'm in L2 too  " } })).status, 204);
    assert.equal((await call(route, { method: "POST", token: sara })).data.code, "REQUEST_ALREADY_PENDING");
    assert.equal(await notifications(s.id, "join_request_received"), 1);
    assert.equal((await participants(s.id)).length, 0); // not in yet

    const [request] = (await requests()).filter((r) => r.sessionId === s.id);
    assert.equal(request.message, "I'm in L2 too");
    assert.equal(request.sessionTitle, "Graphs revision");
    assert.equal(request.student.fullName, "Sara Benali");
    assert.ok(request.student.id && request.student.level);

    assert.equal((await call(route, { method: "DELETE", token: sara })).status, 204);
    assert.equal((await requests()).filter((r) => r.sessionId === s.id).length, 0);
    const twice = await call(route, { method: "DELETE", token: sara });
    assert.equal(twice.status, 409);
    assert.equal(twice.data.code, "JOIN_REQUEST_NOT_PENDING");
  });

  await t.test("the host accepts or declines requests", async () => {
    const s = await newSession({ visibility: "private" });
    await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: sara });
    await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: yacine });
    const mine = (await requests()).filter((r) => r.sessionId === s.id);
    const saraReq = mine.find((r) => r.student.fullName === "Sara Benali");
    const yacineReq = mine.find((r) => r !== saraReq);

    // Only the host answers.
    const notHost = await call(`/join-requests/${saraReq.id}/approve`, { method: "POST", token: yacine });
    assert.equal(notHost.status, 403);
    assert.equal(notHost.data.code, "NOT_SESSION_HOST");
    assert.equal((await call("/join-requests/999999999/approve", { method: "POST", token: host })).status, 404);
    assert.equal((await call("/join-requests/abc/decline", { method: "POST", token: host })).status, 404);

    assert.equal((await call(`/join-requests/${saraReq.id}/approve`, { method: "POST", token: host })).status, 204);
    assert.equal((await call(`/join-requests/${yacineReq.id}/decline`, { method: "POST", token: host })).status, 204);
    assert.equal((await call(`/join-requests/${saraReq.id}/decline`, { method: "POST", token: host })).data.code, "JOIN_REQUEST_NOT_PENDING");

    const people = await participants(s.id);
    assert.deepEqual(people.map((p) => p.name), ["Sara Benali"]);
    assert.equal(await notifications(s.id, "join_request_accepted"), 1);
    assert.equal(await notifications(s.id, "join_request_rejected"), 1);
    assert.equal((await requests()).filter((r) => r.sessionId === s.id).length, 0);
    assert.equal((await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: sara })).data.code, "ALREADY_JOINED");
  });

  await t.test("accepting into a full private session is refused and the request stays pending", async () => {
    const s = await newSession({ visibility: "private", seats: 1 });
    await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: sara });
    await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: yacine });
    const [first, second] = (await requests()).filter((r) => r.sessionId === s.id);
    assert.equal((await call(`/join-requests/${first.id}/approve`, { method: "POST", token: host })).status, 204);
    const full = await call(`/join-requests/${second.id}/approve`, { method: "POST", token: host });
    assert.equal(full.status, 409);
    assert.equal(full.data.code, "SESSION_FULL");
    assert.equal((await requests()).filter((r) => r.sessionId === s.id).length, 1);
  });

  await t.test("a full session says so and opens again when a seat frees up", async () => {
    const s = await newSession({ seats: 1 });
    assert.equal(s.full, false);
    assert.equal(s.seatsLeft, 1);
    const view = async () => (await call(`/sessions/${s.id}`, { method: "PATCH", token: host, body: {} })).data;

    await call(`/sessions/${s.id}/join`, { method: "POST", token: sara });
    assert.equal((await view()).full, true);
    assert.equal((await view()).seatsLeft, 0);

    // The host removes Sara: the seat is free again and Yacine can join.
    const [saraIn] = await participants(s.id);
    assert.equal((await call(`/sessions/${s.id}/participants/${saraIn.id}`, { method: "DELETE", token: host })).status, 204);
    assert.equal((await view()).full, false);
    assert.equal((await view()).seatsLeft, 1);
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: yacine })).status, 204);
  });

  await t.test("a full private session refuses new join requests until a seat frees up", async () => {
    const s = await newSession({ visibility: "private", seats: 1 });
    const route = `/sessions/${s.id}/join-requests`;
    await call(route, { method: "POST", token: sara });
    const [saraReq] = (await requests()).filter((r) => r.sessionId === s.id);
    await call(`/join-requests/${saraReq.id}/approve`, { method: "POST", token: host });

    const refused = await call(route, { method: "POST", token: yacine });
    assert.equal(refused.status, 409);
    assert.equal(refused.data.code, "SESSION_FULL");
    assert.equal(refused.data.message, "This session is full.");
    assert.equal((await requests()).filter((r) => r.sessionId === s.id).length, 0); // nothing stored
    assert.equal(await notifications(s.id, "join_request_received"), 1); // only Sara's, the host is not bothered

    // Sara leaves: the session takes requests again.
    await call(`/sessions/${s.id}/leave`, { method: "POST", token: sara });
    assert.equal((await call(route, { method: "POST", token: yacine })).status, 204);
  });

  await t.test("a cancelled session can't be joined or left", async () => {
    const s = await newSession();
    await call(`/sessions/${s.id}/join`, { method: "POST", token: sara });
    await call(`/sessions/${s.id}`, { method: "DELETE", token: host });
    const join = await call(`/sessions/${s.id}/join`, { method: "POST", token: yacine });
    assert.equal(join.status, 409);
    assert.equal(join.data.code, "SESSION_NOT_OPEN");
    const leave = await call(`/sessions/${s.id}/leave`, { method: "POST", token: sara });
    assert.equal(leave.status, 409);
    assert.equal(leave.data.code, "SESSION_IS_CLOSED");
  });
});
