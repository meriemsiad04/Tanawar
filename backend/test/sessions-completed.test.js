/**
 * End-to-end tests for finished sessions: stored as completed once they have ended, counted in the student's
 * attendance (GET /students/me/attendance, the profile heatmap) with the time spent, and the edit form's unchanged
 * startsAt being ignored.
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("sessions API: completed sessions and attendance", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { completeFinishedSessions } = await import("../src/sessions/completion.js");
  const { TIME_ZONE } = await import("../src/sessions/attendance.js");
  const { findSession, publicSession } = await import("../src/sessions/sessions.js");
  const shownStatus = async (id) => publicSession(await findSession(id, null), null).status;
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

  // Host: Lina. Students: Sara and Yacine. Future times are far ahead so they never overlap with the other test files.
  const host = await login("202131012347");
  const sara = await login("202131012345");
  const yacine = await login("202131012346");
  let day = 60;
  const newSession = async (overrides = {}) =>
    (
      await call("/sessions", {
        method: "POST",
        token: host,
        body: {
          type: "scheduled",
          title: "Exam revision",
          description: "Past exams, corrected together.",
          module: "Algorithmique avancée",
          level: "L2",
          seats: 5,
          duration: 90,
          startsAt: new Date(Date.now() + day++ * 24 * 3600_000).toISOString(),
          mode: "online",
          meetingLink: "https://meet.google.com/abc-defg-hij",
          visibility: "public",
          ...overrides,
        },
      })
    ).data;
  const join = (id, token) => call(`/sessions/${id}/join`, { method: "POST", token });

  // Moves a session (and when its members joined) into the past, as if it had already taken place.
  let daysAgo = 300;
  const moveToPast = async (id, { lateJoinMin = null } = {}) => {
    const start = new Date(Date.now() - daysAgo-- * 24 * 3600_000 - 37 * 60_000);
    const end = new Date(start.getTime() + 90 * 60_000);
    const { rows } = await pool.query(
      "update study_sessions set starts_at = $2, ends_at = $3 where public_id = $1 returning id",
      [id, start, end],
    );
    const joinedAt = lateJoinMin == null ? new Date(start.getTime() - 24 * 3600_000) : new Date(start.getTime() + lateJoinMin * 60_000);
    await pool.query("update session_members set joined_at = $2 where session_id = $1", [rows[0].id, joinedAt]);
    const { rows: d } = await pool.query("select to_char(($1::timestamptz at time zone $2)::date, 'YYYY-MM-DD') as day", [start, TIME_ZONE]);
    return d[0].day;
  };
  const storedStatus = async (id) => (await pool.query("select status from study_sessions where public_id = $1", [id])).rows[0].status;
  const attendance = async (token, from = "2000-01-01") => (await call(`/students/me/attendance?from=${from}`, { token })).data;

  await t.test("an ended session is stored as completed and counts for its participants with the time spent", async () => {
    const s = await newSession();
    assert.equal((await join(s.id, sara)).status, 204);
    const date = await moveToPast(s.id);

    assert.equal(await shownStatus(s.id), "completed"); // the API shows it completed at once
    assert.equal(await storedStatus(s.id), "approved");
    assert.ok((await completeFinishedSessions()) >= 1);
    assert.equal(await storedStatus(s.id), "completed");
    assert.equal(await shownStatus(s.id), "completed");

    const day = (await attendance(sara)).find((d) => d.date === date);
    assert.equal(day.count, 1);
    assert.equal(day.minutes, 90);
    assert.deepEqual(day.sessions, [{ id: s.id, title: "Exam revision" }]);
    // The host's own session is not attendance; a student who didn't join gets nothing for that day.
    assert.equal((await attendance(host)).find((d) => d.date === date), undefined);
    assert.equal((await attendance(yacine)).find((d) => d.date === date), undefined);
  });

  await t.test("joining late counts only the time from joining to the end", async () => {
    const s = await newSession({ title: "Graphs" });
    await join(s.id, yacine);
    const date = await moveToPast(s.id, { lateJoinMin: 30 });
    const day = (await attendance(yacine)).find((d) => d.date === date);
    assert.equal(day.count, 1);
    assert.equal(day.minutes, 60);
  });

  await t.test("a completed session can't be changed, joined or left any more", async () => {
    const s = await newSession({ title: "Trees" });
    await join(s.id, sara);
    await moveToPast(s.id);
    await completeFinishedSessions();
    assert.equal((await call(`/sessions/${s.id}`, { method: "PATCH", token: host, body: { title: "Trees again" } })).status, 409);
    assert.equal((await join(s.id, yacine)).status, 409);
    assert.equal((await call(`/sessions/${s.id}/leave`, { method: "POST", token: sara })).status, 409);
  });

  await t.test("cancelled and upcoming sessions don't count", async () => {
    const before = (await attendance(sara)).reduce((n, d) => n + d.count, 0);
    const upcoming = await newSession({ title: "Upcoming" });
    await join(upcoming.id, sara);
    const cancelled = await newSession({ title: "Cancelled" });
    await join(cancelled.id, sara);
    assert.equal((await call(`/sessions/${cancelled.id}`, { method: "DELETE", token: host })).status, 204);
    const after = await attendance(sara);
    assert.equal(after.reduce((n, d) => n + d.count, 0), before);
  });

  await t.test("attendance: from filters the days, a bad from is a 422, signed-out is a 401", async () => {
    assert.ok((await attendance(sara, "2000-01-01")).length >= 1);
    assert.deepEqual(await attendance(sara, "2999-01-01"), []);
    const bad = await call("/students/me/attendance?from=yesterday", { token: sara });
    assert.equal(bad.status, 422);
    assert.ok(bad.data.fields.from);
    assert.equal((await call("/students/me/attendance")).status, 401);
    assert.equal((await call("/students/me/attendance", { token: sara })).status, 200); // default: the last year
  });

  await t.test("the edit form's unchanged startsAt is ignored", async () => {
    // Scheduled, not started: same startsAt + a new title saves.
    const s = await newSession({ title: "Sorting" });
    const edit = await call(`/sessions/${s.id}`, { method: "PATCH", token: host, body: { title: "Sorting 2", startsAt: s.startsAt, duration: 90 } });
    assert.equal(edit.status, 200);
    assert.equal(edit.data.startsAt, s.startsAt);

    // Instant (already started): the same startsAt is ignored, a different one is still refused.
    const now = await newSession({ type: "instant", title: "Live help", duration: 30, startsAt: undefined });
    const same = await call(`/sessions/${now.id}`, { method: "PATCH", token: host, body: { title: "Live help 2", startsAt: now.startsAt } });
    assert.equal(same.status, 200);
    assert.equal(same.data.title, "Live help 2");
    const other = new Date(new Date(now.startsAt).getTime() + 3600_000).toISOString();
    const moved = await call(`/sessions/${now.id}`, { method: "PATCH", token: host, body: { startsAt: other } });
    assert.equal(moved.status, 422);
    assert.ok(moved.data.fields.startsAt);
    await call(`/sessions/${now.id}`, { method: "DELETE", token: host });
  });
});
