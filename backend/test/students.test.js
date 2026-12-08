/**
 * End-to-end tests for suggestions, modules and friend requests (/students/*).
 * Same setup as sessions.test.js: a database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 * What a run changes (connections, favorite modules, Lina's privacy settings) is put back afterwards.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("students API: suggestions and friends", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const startedAt = new Date();

  // Seed: Sara and Yacine are Informatique L3, Lina is Électronique M1 (all approved). Omar is pending.
  const ids = Object.fromEntries(
    (await pool.query(`select matricule, id, public_id from users where matricule like '2021310123%'`)).rows.map((r) => [r.matricule, r]),
  );
  const SARA = ids["202131012345"], YACINE = ids["202131012346"], LINA = ids["202131012347"], OMAR = ids["202131012348"];
  const linaSettings = (await pool.query(`select friend_requests, profile_visibility from user_settings where user_id = $1`, [LINA.id])).rows[0];

  after(async () => {
    server.close();
    await pool.query(`delete from connections where created_at >= $1`, [startedAt]); // their notifications go with them
    await pool.query(`delete from user_favorite_modules where user_id = $1`, [LINA.id]);
    await pool.query(`update user_settings set friend_requests = $2, profile_visibility = $3 where user_id = $1`, [
      LINA.id, linaSettings.friend_requests, linaSettings.profile_visibility,
    ]);
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: res.status === 204 ? null : await res.json().catch(() => null) };
  };
  const login = async (matricule, password = "demo1234") =>
    (await call("/auth/login", { method: "POST", body: { matricule, password } })).data.token;

  const sara = await login("202131012345");
  const yacine = await login("202131012346");
  const lina = await login("202131012347");
  const omar = await login("202131012348");
  const admin = await login("100000000001", "admin1234");

  const suggestions = async (token) => (await call("/students/me/suggestions", { token })).data;
  const names = async (token) => (await suggestions(token)).map((s) => s.fullName);
  const friendRequest = (token, student) => call(`/students/${student.public_id}/friend-requests`, { method: "POST", token });
  const setLina = (column, value) => pool.query(`update user_settings set ${column} = $2 where user_id = $1`, [LINA.id, value]);

  await t.test("my modules: strong modules, with their open sessions", async () => {
    const { status, data } = await call("/students/me/modules", { token: sara });
    assert.equal(status, 200);
    assert.deepEqual(data.map((m) => m.code), ["BDD", "GL"]);
    assert.ok(data[0].publishedSessions >= 1, "seed has an approved BDD session hosted by Sara");
  });

  await t.test("suggestions: other approved students, same major and level first", async () => {
    const list = await suggestions(sara);
    assert.deepEqual(list.map((s) => s.fullName), ["Yacine Kaci", "Lina Hamidi"]);
    assert.deepEqual(Object.keys(list[0]).sort(), [
      "avatarUrl", "friendStatus", "fullName", "id", "level", "major", "modules", "mutualFriends", "rating", "ratingCount", "verified",
    ]);
    assert.equal(list[0].id, YACINE.public_id);
    assert.deepEqual(list[0].modules, ["RES"]);
    assert.equal(list[0].major, "Informatique");
    assert.equal(list[0].friendStatus, "none");
    assert.equal(list[0].mutualFriends, 0); // no connections in the seed
  });

  await t.test("a shared module ranks a student first", async () => {
    await pool.query(
      `insert into user_favorite_modules (user_id, position, module_id) select $1, 1, id from modules where code = 'BDD'`,
      [LINA.id],
    );
    assert.deepEqual(await names(sara), ["Lina Hamidi", "Yacine Kaci"]);
    assert.deepEqual((await call("/students/me/modules", { token: lina })).data.map((m) => m.code), ["BDD"]);
    await pool.query(`delete from user_favorite_modules where user_id = $1`, [LINA.id]);
  });

  await t.test("privacy settings hide students who wouldn't accept a request", async () => {
    await setLina("friend_requests", "nobody");
    assert.deepEqual(await names(sara), ["Yacine Kaci"]);
    const refused = await friendRequest(sara, LINA);
    assert.equal(refused.status, 403);
    assert.equal(refused.data.code, "FRIEND_REQUESTS_NOT_ALLOWED");

    await setLina("friend_requests", "sameMajor"); // Sara is Informatique, Lina Électronique
    assert.deepEqual(await names(sara), ["Yacine Kaci"]);
    assert.equal((await friendRequest(sara, LINA)).status, 403);

    await setLina("friend_requests", "everyone");
    await setLina("profile_visibility", "friends");
    assert.deepEqual(await names(sara), ["Yacine Kaci"]);
    await setLina("profile_visibility", linaSettings.profile_visibility);
  });

  await t.test("friend request: pending hides the pair, asking back accepts it", async () => {
    assert.equal((await friendRequest(sara, YACINE)).status, 204);
    assert.ok(!(await names(sara)).includes("Yacine Kaci"));
    assert.ok(!(await names(yacine)).includes("Sara Benali"));
    assert.deepEqual((await call("/students/me/friends", { token: sara })).data, []);

    const again = await friendRequest(sara, YACINE);
    assert.equal(again.status, 409);
    assert.equal(again.data.code, "CONNECTION_ALREADY_EXISTS");

    const notified = await pool.query(
      `select count(*)::int as n from notifications where recipient_id = $1 and actor_id = $2 and type = 'connection_request_received'`,
      [YACINE.id, SARA.id],
    );
    assert.equal(notified.rows[0].n, 1);

    // Yacine "adds" Sara back: that accepts her request.
    assert.equal((await friendRequest(yacine, SARA)).status, 204);
    const saraFriends = (await call("/students/me/friends", { token: sara })).data;
    assert.deepEqual(saraFriends.map((f) => f.id), [YACINE.public_id]);
    assert.equal(saraFriends[0].verified, true);
    assert.deepEqual((await call("/students/me/friends", { token: yacine })).data.map((f) => f.fullName), ["Sara Benali"]);
  });

  await t.test("who can't be asked, and who can't ask", async () => {
    const self = await friendRequest(sara, SARA);
    assert.equal(self.status, 400);
    assert.equal(self.data.code, "CANNOT_CONNECT_TO_SELF");

    assert.equal((await friendRequest(sara, OMAR)).data.code, "STUDENT_NOT_FOUND"); // not approved
    assert.equal((await call(`/students/00000000-0000-0000-0000-000000000000/friend-requests`, { method: "POST", token: sara })).status, 404);
    assert.equal((await call(`/students/not-a-uuid/friend-requests`, { method: "POST", token: sara })).status, 404);

    assert.equal((await call("/students/me/suggestions", { token: omar })).data.code, "VERIFICATION_PENDING");
    assert.equal((await call("/students/me/suggestions", { token: admin })).data.code, "STUDENTS_ONLY");
    assert.equal((await call("/students/me/suggestions")).status, 401);
  });
});
