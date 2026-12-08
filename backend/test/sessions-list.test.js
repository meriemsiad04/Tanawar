/**
 * End-to-end tests for GET /sessions: the list behind the Sessions, My bookings, For you pages and the dashboard.
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("sessions API: list", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  let linaMajor; // restored in after()
  const LINA = "(select id from users where matricule = '202131012347')";
  after(async () => {
    server.close();
    await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [created]);
    if (linaMajor) await pool.query(`update user_profiles set department_id = $1 where user_id = ${LINA}`, [linaMajor]);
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

  // GET /sessions only lists sessions whose host is in the viewer's major (listVisibleSessions): for this test, Lina
  // (Électronique in seed.sql) hosts for Sara and Yacine (Informatique), so she is moved to Informatique until the end.
  linaMajor = (await pool.query(`select department_id from user_profiles where user_id = ${LINA}`)).rows[0].department_id;
  await pool.query(`update user_profiles set department_id = (select id from departments where name = 'Informatique') where user_id = ${LINA}`);
  // Host: Lina. Students: Sara and Yacine. Days 120+ so they never overlap with the other test files.
  const host = await login("202131012347");
  const sara = await login("202131012345");
  const yacine = await login("202131012346");
  let day = 120;
  const newSession = async (overrides = {}) =>
    (
      await call("/sessions", {
        method: "POST",
        token: host,
        body: {
          type: "scheduled",
          title: "List test session",
          description: "Checking GET /sessions.",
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
  const list = async (token) => {
    const res = await call("/sessions", { token });
    assert.equal(res.status, 200);
    return res.data;
  };
  const find = async (token, id) => (await list(token)).find((s) => s.id === id);

  await t.test("needs a signed-in student", async () => {
    assert.equal((await call("/sessions")).status, 401);
  });

  await t.test("an approved session is listed to everyone, with myStatus and seats", async () => {
    const s = await newSession();
    const mine = await find(host, s.id);
    assert.equal(mine.myStatus, "host");
    assert.equal(mine.title, "List test session");
    assert.equal(mine.module, "Algorithmique avancée");
    assert.equal(mine.host.name, s.host.name);

    const other = await find(sara, s.id);
    assert.equal(other.myStatus, "none");
    assert.equal(other.joined, 0);
    assert.equal(other.seatsLeft, 3);
    assert.equal(other.status, "approved");
  });

  await t.test("joining and requesting show up in the list", async () => {
    const pub = await newSession();
    assert.equal((await call(`/sessions/${pub.id}/join`, { method: "POST", token: sara })).status, 204);
    const joined = await find(sara, pub.id);
    assert.equal(joined.myStatus, "joined");
    assert.equal(joined.joined, 1);
    assert.equal((await find(yacine, pub.id)).joined, 1);

    const priv = await newSession({ visibility: "private" });
    assert.equal((await find(yacine, priv.id)).visibility, "private");
    assert.equal((await call(`/sessions/${priv.id}/join-requests`, { method: "POST", token: yacine })).status, 204);
    assert.equal((await find(yacine, priv.id)).myStatus, "pending");
    assert.equal((await find(sara, priv.id)).myStatus, "none");
  });

  await t.test("a pending session is listed to its host only", async () => {
    // Admin approval on for this one insert only: the setting is back to off when the transaction commits,
    // so the other test files never see it.
    const client = await pool.connect();
    let id;
    try {
      await client.query("begin");
      await client.query("update platform_settings set require_session_approval = true");
      ({ rows: [{ public_id: id }] } = await client.query(
        `insert into study_sessions (host_id, module_id, level, type, title, description, mode, meeting_url, starts_at, ends_at, seats)
         select u.id, m.id, 'L2', 'scheduled', 'Waiting for approval', 'Pending test.', 'online', 'https://meet.google.com/x',
                now() + interval '200 days', now() + interval '200 days 1 hour', 5
           from users u, modules m where u.matricule = '202131012347' and m.name = 'Algorithmique avancée'
         returning public_id`,
      ));
      await client.query("update platform_settings set require_session_approval = false");
      await client.query("commit");
    } finally {
      client.release();
    }
    created.push(id);
    assert.equal((await find(host, id)).status, "pending");
    assert.equal(await find(sara, id), undefined);
  });

  await t.test("a cancelled session stays visible to its participants only (the host deleted it)", async () => {
    const s = await newSession();
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: sara })).status, 204);
    assert.equal((await call(`/sessions/${s.id}`, { method: "DELETE", token: host })).status, 204);
    assert.equal((await find(sara, s.id)).status, "cancelled");
    assert.equal(await find(host, s.id), undefined);
    assert.equal(await find(yacine, s.id), undefined);
  });

  await t.test("GET /sessions/:id opens the classroom for its host and participants only", async () => {
    const s = await newSession();
    const asHost = await call(`/sessions/${s.id}`, { token: host });
    assert.equal(asHost.status, 200);
    assert.equal(asHost.data.myStatus, "host");
    assert.deepEqual(asHost.data.resources, []);

    assert.equal((await call(`/sessions/${s.id}`, { token: sara })).data.code, "NOT_A_PARTICIPANT");
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: sara })).status, 204);
    const asMember = await call(`/sessions/${s.id}`, { token: sara });
    assert.equal(asMember.status, 200);
    assert.equal(asMember.data.myStatus, "joined");
    assert.equal(asMember.data.joined, 1);

    assert.equal((await call("/sessions/00000000-0000-0000-0000-000000000000", { token: sara })).status, 404);
    assert.equal((await call("/sessions/join-requests", { token: host })).status, 200); // still the requests list, not a session id
  });

  await t.test("upcoming soonest first, then ended ones latest first", async () => {
    const now = Date.now();
    const rows = (await list(sara)).map((s) => {
      const start = new Date(s.startsAt).getTime();
      return { start, ended: start + s.durationMin * 60_000 <= now };
    });
    const upcoming = rows.filter((r) => !r.ended).map((r) => r.start);
    const ended = rows.filter((r) => r.ended).map((r) => r.start);
    assert.deepEqual(rows.map((r) => r.start), [...upcoming, ...ended]);
    assert.deepEqual(upcoming, [...upcoming].sort((a, b) => a - b));
    assert.deepEqual(ended, [...ended].sort((a, b) => b - a));
  });
});
