/**
 * End-to-end tests for Study With Me (docs/study-with-me.md): access rules, validation, the room limit and the
 * response shapes of every endpoint. The timing rules (expiry, late heartbeat, midnight, concurrent joins) are in
 * study-rooms-timing.test.js. They create rooms, so run them on a throwaway database with the migrations and seed.sql:
 *   TEST_DATABASE_URL=postgres://tanawar_app:...@localhost:5432/tanawar_test npm test
 * Lina (202131012347) creates the rooms here and the timing tests use Sara and Yacine, so both files can run at once.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OMAR = "202131012348"; // pending in seed.sql; his account states are changed below and restored in after()

test("study rooms API", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  after(async () => {
    server.close();
    // Remove what this run created (sittings go with the rooms) and give Omar his seed state back.
    await pool.query("delete from study_rooms where public_id = any($1::uuid[])", [created]);
    await pool.query("update users set status = 'active', verification_status = 'pending' where matricule = $1", [OMAR]);
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (route === "/study-rooms" && method === "POST" && res.status === 201) created.push(data.room.id);
    return { status: res.status, data };
  };
  const login = async (matricule, password = "demo1234") =>
    (await call("/auth/login", { method: "POST", body: { matricule, password } })).data.token;
  const create = (token, body) => call("/study-rooms", { method: "POST", token, body });

  const lina = await login("202131012347");
  const omar = await login(OMAR);
  const admin = await login("100000000001", "admin1234");
  const { rows: [{ name: moduleName }] } = await pool.query("select name from modules where code = 'BDD'");
  const { rows: [{ today }] } = await pool.query("select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') as today");

  // Start clean: an interrupted earlier run may have left rooms that count towards Lina's daily limit.
  await pool.query("delete from study_rooms where created_by = (select id from users where matricule = '202131012347')");

  await t.test("only signed-in, approved students", async () => {
    assert.equal((await call("/study-rooms")).status, 401);
    const asAdmin = await call("/study-rooms", { token: admin });
    assert.deepEqual([asAdmin.status, asAdmin.data.code], [403, "FORBIDDEN"]);
    const pending = await call("/study-rooms", { token: omar });
    assert.deepEqual([pending.status, pending.data.code], [403, "VERIFICATION_PENDING"]);

    await pool.query("update users set verification_status = 'rejected' where matricule = $1", [OMAR]);
    assert.equal((await call("/study-rooms", { token: omar })).data.code, "VERIFICATION_REJECTED");
    await pool.query("update users set verification_status = 'approved', status = 'suspended' where matricule = $1", [OMAR]);
    const suspended = await call("/study-rooms", { token: omar });
    assert.deepEqual([suspended.status, suspended.data.code], [403, "ACCOUNT_SUSPENDED"]);
    await pool.query("update users set status = 'banned' where matricule = $1", [OMAR]);
    assert.equal((await call("/study-rooms", { token: omar })).data.code, "ACCOUNT_BANNED");
    await pool.query("update users set status = 'active', verification_status = 'pending' where matricule = $1", [OMAR]);
  });

  await t.test("the rooms-per-day limit holds even when rooms are created at the same time", async () => {
    const { rows: [{ max_study_rooms_per_day: limit }] } = await pool.query("select max_study_rooms_per_day from platform_settings");
    const results = await Promise.all(
      Array.from({ length: limit + 3 }, (_, i) => create(lina, { title: `Limit test ${i}`, module: moduleName })),
    );
    assert.equal(results.filter((r) => r.status === 201).length, limit);
    for (const r of results.filter((r) => r.status !== 201)) {
      assert.deepEqual([r.status, r.data.code], [429, "ROOM_LIMIT"]);
      assert.match(r.data.message, new RegExp(`up to ${limit} rooms a day`));
    }
    // Free Lina's quota for the next tests: deleted rooms no longer count.
    await pool.query("delete from study_rooms where public_id = any($1::uuid[])", [created.splice(0)]);
  });

  await t.test("invalid rooms are refused with one message per field", async () => {
    const bad = await create(lina, { title: "ab", description: "d".repeat(141) });
    assert.deepEqual([bad.status, bad.data.code], [422, "VALIDATION_ERROR"]);
    assert.deepEqual(Object.keys(bad.data.fields).sort(), ["description", "module", "title"]);
    const unknown = await create(lina, { title: "Valid title", module: "Astrologie" });
    assert.deepEqual([unknown.status, Object.keys(unknown.data.fields)], [422, ["module"]]);
    assert.equal(created.length, 0);
  });

  let roomId;
  await t.test("create, list and read a room", async () => {
    const res = await create(lina, { title: "  Graphs revision  ", module: moduleName, description: " BFS and DFS " });
    assert.equal(res.status, 201);
    assert.ok(!Number.isNaN(Date.parse(res.data.serverTime)));
    const room = res.data.room;
    roomId = room.id;
    assert.match(room.id, UUID);
    assert.deepEqual(
      { title: room.title, module: room.module, description: room.description, activeCount: room.activeCount,
        totalSeconds: room.totalSeconds, participants: room.participants },
      { title: "Graphs revision", module: moduleName, description: "BFS and DFS", activeCount: 0, totalSeconds: 0, participants: [] },
    );
    assert.deepEqual([room.creator.fullName, room.creator.avatarUrl], ["Lina Hamidi", null]);

    const list = await call("/study-rooms", { token: lina });
    assert.equal(list.status, 200);
    assert.equal(list.data.myActiveRoomId, null);
    assert.ok(list.data.rooms.some((r) => r.id === roomId));

    const detail = await call(`/study-rooms/${roomId}`, { token: lina });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.room.id, roomId);
    assert.equal(detail.data.room.participants, undefined); // RoomDetail.room is a summary WITHOUT participants
    assert.deepEqual(detail.data.participants, []);
    assert.deepEqual(detail.data.me, { inRoom: false, seconds: 0, sittingSeconds: 0 });

    for (const id of ["abc", "00000000-0000-0000-0000-000000000000"]) {
      const missing = await call(`/study-rooms/${id}`, { token: lina });
      assert.deepEqual([missing.status, missing.data.code], [404, "ROOM_NOT_FOUND"]);
    }
  });

  await t.test("join, heartbeat and leave", async () => {
    const joined = await call(`/study-rooms/${roomId}/join`, { method: "POST", token: lina });
    assert.equal(joined.status, 200);
    assert.deepEqual(joined.data.me, { inRoom: true, seconds: 0, sittingSeconds: 0 });
    const [me] = joined.data.participants;
    assert.deepEqual([me.fullName, me.active, me.sittingSeconds, me.lastSeenAt], ["Lina Hamidi", true, 0, joined.data.serverTime]);

    const list = await call("/study-rooms", { token: lina });
    assert.equal(list.data.myActiveRoomId, roomId);
    assert.equal(list.data.rooms.find((r) => r.id === roomId).activeCount, 1);

    const beat = await call(`/study-rooms/${roomId}/heartbeat`, { method: "POST", token: lina });
    assert.deepEqual([beat.status, beat.data.inRoom], [200, true]);

    const left = await call(`/study-rooms/${roomId}/leave`, { method: "POST", token: lina });
    assert.equal(left.status, 200);
    assert.equal(left.data.me.inRoom, false);
    assert.equal(left.data.participants[0].active, false);

    const late = await call(`/study-rooms/${roomId}/heartbeat`, { method: "POST", token: lina });
    assert.deepEqual([late.status, late.data.code], [409, "NOT_IN_ROOM"]);
    assert.equal((await call(`/study-rooms/${roomId}/leave`, { method: "POST", token: lina })).status, 200); // idempotent
    const unknown = await call("/study-rooms/00000000-0000-0000-0000-000000000000/join", { method: "POST", token: lina });
    assert.deepEqual([unknown.status, unknown.data.code], [404, "ROOM_NOT_FOUND"]);
  });

  await t.test("my stats", async () => {
    const res = await call("/study-rooms/me/stats", { token: lina });
    assert.equal(res.status, 200);
    const s = res.data;
    assert.deepEqual(Object.keys(s).sort(), [
      "active", "bestDaySeconds", "last7", "longestSittingSeconds", "serverTime", "sittings",
      "streakDays", "todaySeconds", "totalSeconds", "weekSeconds",
    ]);
    assert.equal(s.active, null);
    assert.equal(s.sittings, 1);
    // last7: 7 consecutive days, oldest first, ending today in Africa/Algiers.
    assert.equal(s.last7.length, 7);
    assert.equal(s.last7.at(-1).date, today);
    const day = (d) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
    s.last7.forEach((d, i) => i && assert.equal(day(d.date) - day(s.last7[i - 1].date), 1));
    for (const n of [s.todaySeconds, s.weekSeconds, s.totalSeconds, s.bestDaySeconds]) assert.ok(Number.isInteger(n));
  });
});
