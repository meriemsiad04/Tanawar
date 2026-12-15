/**
 * End-to-end tests for listing and reading sessions, on-site sessions, resources and admin approval.
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 * It switches platform_settings.require_session_approval (and puts it back), so test files must not run in parallel.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("sessions API: list, read, resources, approval", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const uploads = await mkdtemp(path.join(os.tmpdir(), "tanawar-test-"));
  process.env.UPLOAD_DIR = uploads;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { config } = await import("../src/config.js");
  config.uploadDir = uploads;
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  const requireApproval = (on) => pool.query("update platform_settings set require_session_approval = $1", [on]);
  let linaMajor; // restored in after()
  const LINA = "(select id from users where matricule = '202131012347')";
  after(async () => {
    server.close();
    await requireApproval(false);
    await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [created]);
    if (linaMajor) await pool.query(`update user_profiles set department_id = $1 where user_id = ${LINA}`, [linaMajor]);
    await pool.end();
    await rm(uploads, { recursive: true, force: true });
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const form = body instanceof FormData;
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && !form && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && (form ? body : JSON.stringify(body)),
    });
    const isJson = res.headers.get("content-type")?.includes("json");
    const data = res.status === 204 ? null : isJson ? await res.json() : Buffer.from(await res.arrayBuffer());
    if (route === "/sessions" && method === "POST" && res.status === 201) created.push(data.id);
    return { status: res.status, data, headers: res.headers };
  };
  const login = async (matricule, password = "demo1234") =>
    (await call("/auth/login", { method: "POST", body: { matricule, password } })).data.token;

  const admin = await login("100000000001", "admin1234");
  // GET /sessions only lists sessions whose host is in the viewer's major (listVisibleSessions): for this test, Lina
  // (Électronique in seed.sql) hosts for Sara and Yacine (Informatique), so she is moved to Informatique until the end.
  linaMajor = (await pool.query(`select department_id from user_profiles where user_id = ${LINA}`)).rows[0].department_id;
  await pool.query(`update user_profiles set department_id = (select id from departments where name = 'Informatique') where user_id = ${LINA}`);
  const sara = await login("202131012345");
  const yacine = await login("202131012346");
  const lina = await login("202131012347");
  const omar = await login("202131012348"); // not approved

  let day = 60; // far from the other test files' sessions
  const body = (overrides = {}) => ({
    type: "scheduled",
    title: "Transactions revision",
    description: "ACID and isolation levels.",
    module: "Bases de données",
    level: "L3",
    seats: 5,
    duration: 60,
    startsAt: new Date(Date.now() + day++ * 24 * 3600_000).toISOString(),
    mode: "online",
    meetingLink: "https://meet.google.com/abc-defg-hij",
    location: null,
    visibility: "public",
    ...overrides,
  });
  const create = (token, overrides) => call("/sessions", { method: "POST", token, body: body(overrides) });
  const listed = async (token, id) => (await call("/sessions", { token })).data.find((s) => s.id === id);
  const pdf = (name = "Série d’exercices.pdf", content = "%PDF-1.4 test") => {
    const form = new FormData();
    form.append("file", new Blob([content], { type: "application/pdf" }), name);
    return form;
  };

  await t.test("every route needs a signed-in, approved account", async () => {
    const s = (await create(lina)).data;
    for (const route of ["/sessions", `/sessions/${s.id}`]) {
      assert.equal((await call(route)).status, 401);
      assert.equal((await call(route, { token: "not-a-token" })).status, 401);
      assert.equal((await call(route, { token: omar })).data.code, "VERIFICATION_PENDING");
    }
    assert.equal((await call("/admin/sessions")).status, 401);
    assert.equal((await call("/admin/sessions", { token: sara })).status, 403);
    assert.equal((await call(`/admin/sessions/${s.id}/approve`, { method: "POST", token: lina })).status, 403);
    assert.equal((await call("/sessions/00000000-0000-0000-0000-000000000000", { token: sara })).status, 404);
    assert.equal((await call("/sessions/42", { token: sara })).status, 404);
  });

  await t.test("every on-site location of the form works: create, edit, delete", async () => {
    for (const location of ["Amphi A", "Amphi B", "Bloc 2, Salle 7", "Bloc 5, Salle 12", "Bibliothèque Centrale"]) {
      const { status, data } = await create(lina, { mode: "onsite", meetingLink: null, location });
      assert.equal(status, 201, location);
      assert.equal(data.location, location);
    }
    const s = (await create(lina, { mode: "onsite", meetingLink: null, location: "Amphi A" })).data;
    const moved = await call(`/sessions/${s.id}`, { method: "PATCH", token: lina, body: { mode: "onsite", location: "Amphi B", title: "Moved room" } });
    assert.equal(moved.status, 200);
    assert.deepEqual([moved.data.location, moved.data.title, moved.data.meetingLink], ["Amphi B", "Moved room", null]);
    const online = await call(`/sessions/${s.id}`, { method: "PATCH", token: lina, body: { mode: "online", meetingLink: "https://meet.jit.si/x" } });
    assert.deepEqual([online.data.mode, online.data.location], ["online", null]);
    assert.equal((await call(`/sessions/${s.id}`, { method: "PATCH", token: sara, body: { title: "Not mine" } })).status, 403);
    assert.equal((await call(`/sessions/${s.id}`, { method: "DELETE", token: sara })).status, 403);
    assert.equal((await call(`/sessions/${s.id}`, { method: "DELETE", token: lina })).status, 204);
    assert.equal(await listed(lina, s.id), undefined);
  });

  await t.test("list: myStatus per viewer, private meeting link only for those let in", async () => {
    const s = (await create(lina, { visibility: "private" })).data;
    assert.equal((await listed(lina, s.id)).myStatus, "host");
    const outsider = await listed(sara, s.id);
    assert.deepEqual([outsider.myStatus, outsider.meetingLink], ["none", null]);
    assert.equal(typeof outsider.host.name, "string");
    assert.equal(outsider.host.verified, true);
    assert.equal((await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: sara })).status, 204);
    assert.equal((await listed(sara, s.id)).myStatus, "pending");
    const [request] = (await call("/sessions/join-requests", { token: lina })).data.filter((r) => r.sessionId === s.id);
    assert.equal((await call(`/join-requests/${request.id}/approve`, { method: "POST", token: lina })).status, 204);
    const member = await listed(sara, s.id);
    assert.deepEqual([member.myStatus, member.joined, member.meetingLink], ["joined", 1, s.meetingLink]);
    // A cancelled session stays visible to its participants only, and has no classroom.
    await call(`/sessions/${s.id}`, { method: "DELETE", token: lina });
    assert.equal((await listed(sara, s.id)).status, "cancelled");
    assert.equal(await listed(yacine, s.id), undefined);
    assert.equal((await call(`/sessions/${s.id}`, { token: sara })).data.code, "SESSION_NOT_OPEN");
  });

  await t.test("classroom: host and participants only; join and leave", async () => {
    const s = (await create(lina, { type: "instant", startsAt: undefined, duration: 30, mode: "onsite", meetingLink: null, location: "Amphi A" })).data;
    assert.equal((await call(`/sessions/${s.id}`, { token: sara })).data.code, "NOT_A_PARTICIPANT");
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: sara })).status, 204);
    const room = await call(`/sessions/${s.id}`, { token: sara });
    assert.equal(room.status, 200);
    assert.deepEqual([room.data.status, room.data.myStatus, room.data.location, room.data.resources], ["active", "joined", "Amphi A", []]);
    assert.equal((await call(`/sessions/${s.id}/leave`, { method: "POST", token: sara })).status, 204);
    assert.equal((await call(`/sessions/${s.id}`, { token: sara })).status, 403);
    await call(`/sessions/${s.id}`, { method: "DELETE", token: lina });
  });

  await t.test("resources: files and links are stored, downloadable by those in the session", async () => {
    const s = (await create(lina)).data;
    const route = `/sessions/${s.id}/resources`;
    assert.equal((await call(route, { method: "POST", token: sara, body: pdf() })).status, 403);

    const file = await call(route, { method: "POST", token: lina, body: pdf() });
    assert.equal(file.status, 201);
    assert.deepEqual([file.data.kind, file.data.name], ["file", "Série d’exercices.pdf"]);
    const link = await call(route, { method: "POST", token: lina, body: { url: "https://example.com/course" } });
    assert.deepEqual([link.status, link.data.kind, link.data.url], [201, "link", "https://example.com/course"]);

    assert.equal((await call(route, { method: "POST", token: lina, body: { url: "javascript:alert(1)" } })).status, 422);
    assert.equal((await call(route, { method: "POST", token: lina, body: pdf("fake.pdf", "<script>") })).status, 415);
    assert.equal((await call(route, { method: "POST", token: lina, body: pdf("big.pdf", "%PDF-" + "a".repeat(10 * 1024 * 1024)) })).status, 413);
    assert.equal((await readdir(path.join(uploads, "resources"))).length, 1, "refused files are not kept");

    assert.equal((await call(file.data.url, { token: sara })).status, 403);
    assert.equal((await call(file.data.url)).status, 401);
    await call(`/sessions/${s.id}/join`, { method: "POST", token: sara });
    const download = await call(file.data.url, { token: sara });
    assert.equal(download.status, 200);
    assert.equal(download.data.toString(), "%PDF-1.4 test");
    assert.match(download.headers.get("content-disposition"), /^attachment/);
    assert.equal((await call(file.data.url, { token: admin })).status, 200);
    const room = await call(`/sessions/${s.id}`, { token: sara });
    assert.deepEqual(room.data.resources.map((r) => r.kind), ["file", "link"]);

    assert.equal((await call(`${route}/${file.data.id}`, { method: "DELETE", token: sara })).status, 403);
    assert.equal((await call(`${route}/${file.data.id}`, { method: "DELETE", token: lina })).status, 204);
    assert.deepEqual(await readdir(path.join(uploads, "resources")), []);
    await call(`/sessions/${s.id}`, { method: "DELETE", token: lina });
  });

  await t.test("with approval on, scheduled sessions wait; instant ones don't", async () => {
    await requireApproval(true);
    const s = (await create(lina)).data;
    assert.equal(s.status, "pending");
    assert.equal((await listed(lina, s.id)).status, "pending");
    assert.equal(await listed(sara, s.id), undefined);
    assert.equal((await call(`/sessions/${s.id}`, { token: sara })).status, 404);
    assert.equal((await call(`/sessions/${s.id}`, { token: lina })).status, 200);
    assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token: sara })).data.code, "SESSION_NOT_OPEN");

    const queue = await call("/admin/sessions?status=pending&type=scheduled&sort=startsAt&order=asc&page=1&pageSize=20", { token: admin });
    assert.equal(queue.status, 200);
    assert.ok(queue.data.items.some((i) => i.id === s.id && i.status === "pending" && i.host.matricule === "202131012347"));
    assert.ok(queue.data.facets.modules.includes("Bases de données"));
    assert.equal((await call("/admin/sessions?sort=password", { token: admin })).status, 400);
    assert.equal((await call("/admin/sessions?status=nope", { token: admin })).status, 400);
    const search = await call(`/admin/sessions?q=${encodeURIComponent("100%_")}&host=lina&from=2020-01-01&to=2099-01-01&module=${encodeURIComponent("Bases de données")}`, { token: admin });
    assert.deepEqual([search.status, search.data.total], [200, 0]);

    assert.equal((await call(`/admin/sessions/${s.id}/approve`, { method: "POST", token: admin, body: {} })).status, 204);
    assert.equal((await listed(sara, s.id)).status, "approved");
    assert.equal((await call(`/admin/sessions/${s.id}/approve`, { method: "POST", token: admin })).data.code, "INVALID_TRANSITION");
    assert.equal((await call(`/admin/sessions/${s.id}/reject`, { method: "POST", token: admin })).data.code, "INVALID_TRANSITION");

    const refused = (await create(lina, { mode: "onsite", meetingLink: null, location: "Amphi B" })).data;
    assert.equal((await call(`/admin/sessions/${refused.id}/reject`, { method: "POST", token: admin, body: { reason: "Room is closed that day" } })).status, 204);
    assert.equal(await listed(sara, refused.id), undefined);
    const mine = await listed(lina, refused.id);
    assert.deepEqual([mine.status, mine.statusReason], ["rejected", "Room is closed that day"]);
    const detail = (await call(`/admin/sessions/${refused.id}`, { token: admin })).data;
    // notes: [] once migration 009 (session_admin_notes) is applied, null ("not available yet") before it.
    assert.deepEqual([detail.status, detail.location, detail.participants, detail.notes ?? []], ["rejected", "Amphi B", [], []]);
    assert.deepEqual(detail.history.map((h) => h.action), ["submitted", "rejected"]);

    // The reason is optional in the form, required by the table.
    const noReason = (await create(lina)).data;
    assert.equal((await call(`/admin/sessions/${noReason.id}/reject`, { method: "POST", token: admin, body: {} })).status, 204);

    const instant = (await create(lina, { type: "instant", startsAt: undefined, duration: 15 })).data;
    assert.equal(instant.status, "active");
    assert.equal((await call(`/admin/sessions/${instant.id}/reject`, { method: "POST", token: admin })).data.code, "INVALID_TRANSITION");
    await call(`/sessions/${instant.id}`, { method: "DELETE", token: lina });

    const approvals = await pool.query(
      `select n.type from notifications n join study_sessions s on s.id = n.session_id where s.public_id = $1`,
      [s.id],
    );
    assert.ok(approvals.rows.some((r) => r.type === "session_approved"));
  });
});
