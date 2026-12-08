/**
 * End-to-end tests for the admin side of Study With Me (docs/study-with-me-admin.md): access, the overview / list /
 * detail / reports / analytics shapes, and every moderation action with its effect on the students' side.
 * Needs a throwaway database with migrations 001-004 and seed.sql:
 *   TEST_DATABASE_URL=postgres://tanawar_app:...@localhost:5432/tanawar_test npm test
 * Yacine (202131012346) hosts the room, Lina (…47) and Sara (…45) study in it.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASON = "Disturbing the other students.";

test("admin study rooms API", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  after(async () => {
    server.close();
    await pool.query("delete from study_rooms where public_id = any($1::uuid[])", [created]); // events, notes, reports, sittings go with it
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

  const [yacine, lina, sara, admin] = [
    await login("202131012346"),
    await login("202131012347"),
    await login("202131012345"),
    await login("100000000001", "admin1234"),
  ];
  const as = (token) => (route, opts = {}) => call(route, { ...opts, token });
  const adm = as(admin);
  const { rows: [{ name: moduleName }] } = await pool.query("select name from modules where code = 'BDD'");
  const { rows: [{ id: linaId, public_id: linaPublic }] } = await pool.query("select id, public_id from users where matricule = '202131012347'");
  const { rows: [{ public_id: saraPublic }] } = await pool.query("select public_id from users where matricule = '202131012345'");
  await pool.query("delete from study_rooms where created_by = (select id from users where matricule = '202131012346')");

  const room = (await call("/study-rooms", { method: "POST", token: yacine, body: { title: "Admin test room", module: moduleName, description: "moderation" } })).data.room;
  const R = `/admin/study-rooms/${room.id}`;
  assert.ok(UUID.test(room.id));
  await call(`/study-rooms/${room.id}/join`, { method: "POST", token: lina });
  await call(`/study-rooms/${room.id}/join`, { method: "POST", token: sara });

  await t.test("admins only", async () => {
    for (const route of ["/admin/study-rooms", "/admin/study-rooms/overview", "/admin/study-rooms/analytics", "/admin/study-rooms/reports", R]) {
      assert.equal((await call(route)).status, 401, route);
      assert.equal((await call(route, { token: lina })).status, 403, route);
    }
    for (const route of [`${R}/close`, `${R}/notes`, `${R}/participants/${linaPublic}/warn`]) {
      assert.equal((await call(route, { method: "POST", body: {} })).status, 401, route);
      assert.equal((await call(route, { method: "POST", body: {}, token: lina })).status, 403, route);
    }
  });

  await t.test("overview, list and detail show the room as active", async () => {
    const overview = (await adm("/admin/study-rooms/overview")).data;
    assert.ok(overview.studyingNow >= 2 && overview.activeRooms >= 1 && overview.totalRooms >= 1);
    assert.ok(!Number.isNaN(Date.parse(overview.serverTime)));

    const list = (await adm(`/admin/study-rooms?q=admin%20test&status=active&sort=participants&order=desc`)).data;
    assert.equal(list.visibilityAvailable, false);
    assert.ok(list.facets.modules.includes(moduleName));
    const item = list.items.find((i) => i.id === room.id);
    assert.equal(item.status, "active");
    assert.equal(item.activeCount, 2);
    assert.equal(item.participantCount, 2);
    assert.equal(item.host.matricule, "202131012346");
    assert.equal(item.openReports, 0);

    const detail = (await adm(R)).data;
    assert.equal(detail.participants.length, 2);
    assert.ok(detail.participants.every((p) => p.active && p.matricule && !p.warned));
    assert.equal(detail.host.roomsCreated >= 1, true);
    assert.deepEqual(detail.activity.map((a) => a.type).sort(), ["created", "joined", "joined"]);
    assert.deepEqual([detail.reports, detail.notes, detail.closedAt], [[], [], null]);

    assert.equal((await adm("/admin/study-rooms?status=nope")).status, 400);
    assert.equal((await adm("/admin/study-rooms?sort=password")).status, 400);
    assert.equal((await adm("/admin/study-rooms?from=yesterday")).status, 400);
    assert.equal((await adm("/admin/study-rooms/not-a-uuid")).data.code, "ROOM_NOT_FOUND");
    assert.equal((await adm("/admin/study-rooms/11111111-1111-4111-8111-111111111111")).status, 404);
    assert.equal((await adm("/admin/study-rooms?q=%25")).data.total, 0); // % is not a wildcard
  });

  await t.test("warn: reason required, recorded, the student is notified", async () => {
    const short = await adm(`${R}/participants/${linaPublic}/warn`, { method: "POST", body: { reason: "no" } });
    assert.deepEqual([short.status, short.data.code], [422, "VALIDATION_ERROR"]);
    assert.equal((await adm(`${R}/participants/${linaPublic}/warn`, { method: "POST", body: { reason: REASON } })).status, 204);
    const { rows } = await pool.query(
      `select n.type, e.reason from notifications n join study_room_events e on e.id = n.study_room_event_id
        where n.recipient_id = $1 and e.type = 'user_warned' and n.actor_id is not null`,
      [linaId],
    );
    assert.deepEqual(rows.at(-1), { type: "account_warning", reason: REASON });
    const detail = (await adm(R)).data;
    assert.equal(detail.participants.find((p) => p.id === linaPublic).warned, true);
    assert.equal(detail.activity[0].type, "user_warned");
    assert.match(detail.activity[0].target, /^Lina/);
    const stranger = "11111111-1111-4111-8111-111111111111";
    assert.equal((await adm(`${R}/participants/${stranger}/warn`, { method: "POST", body: { reason: REASON } })).data.code, "STUDENT_NOT_FOUND");
  });

  await t.test("remove: ends that sitting, 409 when not in the room, the student cannot heartbeat", async () => {
    assert.equal((await adm(`${R}/participants/${saraPublic}/remove`, { method: "POST", body: { reason: "x" } })).status, 422);
    assert.equal((await adm(`${R}/participants/${saraPublic}/remove`, { method: "POST", body: { reason: REASON } })).status, 204);
    const again = await adm(`${R}/participants/${saraPublic}/remove`, { method: "POST", body: { reason: REASON } });
    assert.deepEqual([again.status, again.data.code], [409, "NOT_IN_ROOM"]);
    assert.deepEqual((await call(`/study-rooms/${room.id}/heartbeat`, { method: "POST", token: sara })).data.code, "NOT_IN_ROOM");
    const { rows } = await pool.query(
      `select s.end_reason from study_sittings s join users u on u.id = s.student_id where u.public_id = $1 and s.room_id = (select id from study_rooms where public_id = $2)`,
      [saraPublic, room.id],
    );
    assert.deepEqual(rows.map((r) => r.end_reason), ["removed"]);
    const detail = (await adm(R)).data;
    assert.equal(detail.participants.find((p) => p.id === saraPublic).active, false);
    assert.equal(detail.activeCount, 1);
    assert.ok(detail.activity.some((a) => a.type === "participant_removed" && a.target === "Sara Benali"));
    // The removed sitting kept its time: history is never rewritten.
    assert.ok(detail.participants.find((p) => p.id === saraPublic).seconds >= 0);
  });

  await t.test("notes", async () => {
    for (const body of [{}, { text: "   " }, { text: "x".repeat(1001) }]) assert.equal((await adm(`${R}/notes`, { method: "POST", body })).status, 422);
    const note = await adm(`${R}/notes`, { method: "POST", body: { text: "  Watch this room.  " } });
    assert.equal(note.status, 201);
    assert.deepEqual([note.data.text, typeof note.data.by, !Number.isNaN(Date.parse(note.data.at))], ["Watch this room.", "string", true]);
    assert.equal((await adm(R)).data.notes[0].id, note.data.id);
  });

  await t.test("reports: students file them, admins decide once", async () => {
    const report = (token, body) => call(`/study-rooms/${room.id}/report`, { method: "POST", token, body });
    assert.equal((await report(lina, { reason: "x" })).status, 422);
    assert.equal((await report(lina, { reason: "Spam", studentId: linaPublic })).status, 422); // not yourself
    assert.equal((await report(lina, { reason: "Spam", studentId: "11111111-1111-4111-8111-111111111111" })).status, 422);
    assert.equal((await report(lina, { reason: "Spam", details: "Loud", studentId: saraPublic })).status, 204);
    assert.equal((await report(lina, { reason: "Spam", studentId: saraPublic })).data.code, "ALREADY_REPORTED");
    assert.equal((await report(lina, { reason: "Off topic" })).status, 204); // the room itself
    assert.equal((await report(admin, { reason: "Spam" })).status, 403);

    const queue = (await adm("/admin/study-rooms/reports?status=open")).data;
    const mine = queue.items.filter((r) => r.room.id === room.id);
    assert.equal(mine.length, 2);
    assert.deepEqual(mine.map((r) => r.at), mine.map((r) => r.at).sort()); // open: oldest first
    assert.equal(mine[0].reportedUser.id, saraPublic);
    assert.equal(mine[0].reporter.id, linaPublic);
    assert.equal(mine[1].reportedUser, null);
    assert.equal((await adm(`/admin/study-rooms?reported=true`)).data.items.find((i) => i.id === room.id).openReports, 2);

    assert.equal((await adm(`${R}/reports/${mine[0].id}/resolve`, { method: "POST", body: { note: "Spoke to her." } })).status, 204);
    assert.equal((await adm(`${R}/reports/${mine[0].id}/dismiss`, { method: "POST", body: {} })).data.code, "INVALID_TRANSITION");
    assert.equal((await adm(`${R}/reports/${mine[1].id}/dismiss`, { method: "POST", body: {} })).status, 204);
    assert.equal((await adm(`${R}/reports/99999999/resolve`, { method: "POST", body: {} })).status, 404);

    const detail = (await adm(R)).data;
    assert.deepEqual(detail.reports.map((r) => r.status).sort(), ["dismissed", "resolved"]);
    const resolved = detail.reports.find((r) => r.status === "resolved");
    assert.deepEqual([resolved.resolution, typeof resolved.resolvedBy], ["Spoke to her.", "string"]);
    assert.equal(detail.openReports, 0);
    const decided = (await adm("/admin/study-rooms/reports?status=resolved")).data;
    assert.ok(decided.items.some((r) => r.id === mine[0].id && r.room.id === room.id));
    assert.equal((await adm("/admin/study-rooms/reports?status=maybe")).status, 400);
  });

  await t.test("close: ends every sitting, hides and blocks the room, notifies the host; reopen undoes it", async () => {
    assert.equal((await adm(`${R}/close`, { method: "POST", body: { reason: "short" } })).status, 422);
    assert.equal((await adm(`${R}/reopen`, { method: "POST", body: {} })).data.code, "INVALID_TRANSITION"); // not closed yet
    assert.equal((await call(`/study-rooms/${room.id}/join`, { method: "POST", token: sara })).status, 200); // back in: Sara and Lina
    assert.equal((await adm(R)).data.activeCount, 2);

    assert.equal((await adm(`${R}/close`, { method: "POST", body: { reason: "Repeated disturbance of the room." } })).status, 204);
    assert.equal((await adm(`${R}/close`, { method: "POST", body: { reason: "Repeated disturbance of the room." } })).data.code, "INVALID_TRANSITION");

    const closed = (await adm(R)).data;
    assert.equal(closed.status, "closed");
    assert.equal(closed.activeCount, 0);
    assert.equal(closed.closedReason, "Repeated disturbance of the room.");
    assert.ok(closed.closedAt && closed.closedBy);
    assert.ok(closed.participants.every((p) => !p.active));
    const event = closed.activity.find((a) => a.type === "closed");
    assert.equal(event.ended, 2);
    const { rows: ended } = await pool.query(
      `select end_reason from study_sittings where room_id = (select id from study_rooms where public_id = $1) and joined_at > now() - interval '1 minute' and end_reason = 'room_closed'`,
      [room.id],
    );
    assert.equal(ended.length, 2);
    assert.equal((await adm("/admin/study-rooms?status=closed")).data.items.some((i) => i.id === room.id), true);

    // Students: gone from the list, can't be joined or read; the host was told.
    assert.equal((await call("/study-rooms", { token: lina })).data.rooms.some((r) => r.id === room.id), false);
    assert.equal((await call(`/study-rooms/${room.id}/join`, { method: "POST", token: lina })).data.code, "ROOM_NOT_FOUND");
    assert.equal((await call(`/study-rooms/${room.id}`, { token: lina })).status, 404);
    const { rows: told } = await pool.query(
      `select n.type from notifications n join study_room_events e on e.id = n.study_room_event_id
        where e.room_id = (select id from study_rooms where public_id = $1) and e.type = 'closed' and n.recipient_id = (select created_by from study_rooms where public_id = $1)`,
      [room.id],
    );
    assert.deepEqual(told, [{ type: "study_room_closed" }]);

    assert.equal((await adm(`${R}/reopen`, { method: "POST", body: { reason: "Sorted out with the host." } })).status, 204);
    assert.equal((await adm(`${R}/reopen`, { method: "POST", body: {} })).data.code, "INVALID_TRANSITION");
    const reopened = (await adm(R)).data;
    assert.deepEqual([reopened.status, reopened.closedAt, reopened.closedBy, reopened.closedReason], ["ended", null, null, null]);
    assert.equal((await call("/study-rooms", { token: lina })).data.rooms.some((r) => r.id === room.id), true);
    assert.equal((await call(`/study-rooms/${room.id}/join`, { method: "POST", token: lina })).status, 200);
    assert.equal((await adm(R)).data.status, "active");
    assert.deepEqual(
      (await adm(R)).data.activity.filter((a) => ["closed", "reopened"].includes(a.type)).map((a) => a.type),
      ["reopened", "closed"], // newest first
    );
  });

  await t.test("analytics: one entry per day, a 7 × 12 grid, at most six rooms", async () => {
    for (const days of [7, 30, 90]) {
      const a = (await adm(`/admin/study-rooms/analytics?days=${days}`)).data;
      assert.equal(a.days, days);
      assert.equal(a.hours.length, days);
      assert.equal(a.dailyActive.length, days);
      assert.equal(a.averageByDay.length, days);
      assert.equal(a.weeklyActive.length, 12);
      assert.equal(a.periods.length, 7);
      assert.ok(a.periods.every((row) => row.length === 12 && row.every((s) => s >= 0)));
      assert.ok(a.hours.at(-1).date >= a.hours[0].date);
      assert.ok(a.topRooms.length <= 6);
      // every slice of a sitting lands in one day and one band, so both views of the same seconds agree
      const byDay = a.hours.reduce((sum, h) => sum + h.seconds, 0);
      const byBand = a.periods.flat().reduce((sum, s) => sum + s, 0);
      assert.ok(Math.abs(byDay - byBand) <= days + 84, `${byDay} vs ${byBand}`); // floors
      assert.ok(a.sittings >= 1 && a.hours.at(-1).seconds >= 0);
    }
    assert.equal((await adm("/admin/study-rooms/analytics?days=5")).status, 400);
    const top = (await adm("/admin/study-rooms/analytics?days=7")).data.topRooms.find((r) => r.id === room.id);
    assert.ok(top && top.students >= 2 && ["active", "ended"].includes(top.status));
  });
});
