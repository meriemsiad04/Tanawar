/**
 * End-to-end tests for suggestions, modules and friend requests (/students/*).
 * Same setup as sessions.test.js: a database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 * The tests use throwaway students created here (password "demo1234"), so the data already in the database
 * (seed accounts, friend requests made by hand) doesn't matter. Afterwards they are anonymized with
 * delete_account() (the API role can't erase rows from users).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;
// bcrypt hash of "demo1234" (the one seed.sql uses).
const DEMO_HASH = "$2a$10$FzT62LjPryLw/ACppYqnS.GVRI7kk7eOUEt5KKpzehS2NwE9gHorS";

test("students API: suggestions and friends", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  after(async () => {
    server.close();
    await pool.query("select delete_account(id) from users where id = any($1::bigint[]) and deleted_at is null", [created]);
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

  /** A new student: { id, public_id, matricule, name, token }. `strong` = module codes. */
  let n = 0;
  const newStudent = async ({ name, department = "Informatique", level = "L3", strong = [], status = "approved" }) => {
    const matricule = `2098${String(Date.now()).slice(-6)}${String(n++).padStart(2, "0")}`;
    const { rows } = await pool.query(
      `insert into users (email, full_name, matricule, password_hash, verification_status, email_verified_at)
       values ($1, $2, $3, $4, $5, now()) returning id, public_id`,
      [`students-test-${matricule}@tanawar.dev`, name, matricule, DEMO_HASH, status],
    );
    const { id, public_id } = rows[0];
    created.push(id);
    await pool.query("insert into user_settings (user_id) values ($1)", [id]);
    if (status === "approved") {
      await pool.query(
        `insert into user_profiles (user_id, department_id, level) select $1, id, $3 from departments where name = $2`,
        [id, department, level],
      );
      await pool.query(
        `insert into user_strong_modules (user_id, position, module_id)
         select $1, x.position, m.id from unnest($2::text[]) with ordinality as x(code, position) join modules m on m.code = x.code`,
        [id, strong],
      );
    }
    return { id, public_id, matricule, name, token: await login(matricule) };
  };

  // Me: Informatique L3, good at BDD and GL. Others: same major and level / another major / not approved yet.
  const me = await newStudent({ name: "Test Me", strong: ["BDD", "GL"] });
  const sameClass = await newStudent({ name: "Test Same Class", strong: ["RES"] });
  const otherMajor = await newStudent({ name: "Test Other Major", department: "Électronique", level: "M1" });
  const pending = await newStudent({ name: "Test Pending", status: "pending" });
  const admin = await login("100000000001", "admin1234");

  // Only this test's students are checked: the database (and other test files, run in parallel) have more.
  const mine = new Set([me, sameClass, otherMajor, pending].map((s) => s.public_id));
  const suggestions = async (s) => (await call("/students/me/suggestions", { token: s.token })).data.filter((x) => mine.has(x.id));
  const names = async (s) => (await suggestions(s)).map((x) => x.fullName);
  const friendRequest = (from, to) => call(`/students/${to.public_id}/friend-requests`, { method: "POST", token: from.token });
  const setOtherMajor = (column, value) => pool.query(`update user_settings set ${column} = $2 where user_id = $1`, [otherMajor.id, value]);

  await t.test("my modules: strong modules, with their open sessions", async () => {
    const { status, data } = await call("/students/me/modules", { token: me.token });
    assert.equal(status, 200);
    assert.deepEqual(data.map((m) => m.code), ["BDD", "GL"]);
    assert.equal(typeof data[0].publishedSessions, "number");
  });

  await t.test("suggestions: other approved students, same major and level first", async () => {
    const list = await suggestions(me);
    assert.deepEqual(list.map((s) => s.fullName), ["Test Same Class", "Test Other Major"]);
    assert.deepEqual(Object.keys(list[0]).sort(), [
      "avatarUrl", "friendStatus", "fullName", "id", "level", "major", "modules", "mutualFriends", "rating", "ratingCount", "verified",
    ]);
    assert.equal(list[0].id, sameClass.public_id);
    assert.deepEqual(list[0].modules, ["RES"]);
    assert.equal(list[0].major, "Informatique");
    assert.equal(list[0].friendStatus, "none");
    assert.equal(list[0].mutualFriends, 0); // no connections in the seed
  });

  await t.test("a shared module ranks a student first", async () => {
    await pool.query(
      `insert into user_favorite_modules (user_id, position, module_id) select $1, 1, id from modules where code = 'BDD'`,
      [otherMajor.id],
    );
    assert.deepEqual(await names(me), ["Test Other Major", "Test Same Class"]);
    assert.deepEqual((await call("/students/me/modules", { token: otherMajor.token })).data.map((m) => m.code), ["BDD"]);
    await pool.query(`delete from user_favorite_modules where user_id = $1`, [otherMajor.id]);
  });

  await t.test("privacy settings hide students who wouldn't accept a request", async () => {
    await setOtherMajor("friend_requests", "nobody");
    assert.deepEqual(await names(me), ["Test Same Class"]);
    const refused = await friendRequest(me, otherMajor);
    assert.equal(refused.status, 403);
    assert.equal(refused.data.code, "FRIEND_REQUESTS_NOT_ALLOWED");

    await setOtherMajor("friend_requests", "sameMajor"); // I'm Informatique, they're Électronique
    assert.deepEqual(await names(me), ["Test Same Class"]);
    assert.equal((await friendRequest(me, otherMajor)).status, 403);

    await setOtherMajor("friend_requests", "everyone");
    await setOtherMajor("profile_visibility", "friends");
    assert.deepEqual(await names(me), ["Test Same Class"]);
    await setOtherMajor("profile_visibility", "everyone");
  });

  await t.test("friend request: pending hides the pair, asking back accepts it", async () => {
    assert.equal((await friendRequest(me, sameClass)).status, 204);
    assert.ok(!(await names(me)).includes("Test Same Class"));
    assert.ok(!(await names(sameClass)).includes("Test Me"));
    assert.deepEqual((await call("/students/me/friends", { token: me.token })).data, []);

    const again = await friendRequest(me, sameClass);
    assert.equal(again.status, 409);
    assert.equal(again.data.code, "CONNECTION_ALREADY_EXISTS");

    const notified = await pool.query(
      `select count(*)::int as n from notifications where recipient_id = $1 and actor_id = $2 and type = 'connection_request_received'`,
      [sameClass.id, me.id],
    );
    assert.equal(notified.rows[0].n, 1);

    // They "add" me back: that accepts my request.
    assert.equal((await friendRequest(sameClass, me)).status, 204);
    const myFriends = (await call("/students/me/friends", { token: me.token })).data;
    assert.deepEqual(myFriends.map((f) => f.id), [sameClass.public_id]);
    assert.equal(myFriends[0].verified, true);
    assert.deepEqual((await call("/students/me/friends", { token: sameClass.token })).data.map((f) => f.fullName), ["Test Me"]);
  });

  await t.test("who can't be asked, and who can't ask", async () => {
    const self = await friendRequest(me, me);
    assert.equal(self.status, 400);
    assert.equal(self.data.code, "CANNOT_CONNECT_TO_SELF");

    assert.equal((await friendRequest(me, pending)).data.code, "STUDENT_NOT_FOUND"); // not approved
    assert.equal((await call(`/students/00000000-0000-0000-0000-000000000000/friend-requests`, { method: "POST", token: me.token })).status, 404);
    assert.equal((await call(`/students/not-a-uuid/friend-requests`, { method: "POST", token: me.token })).status, 404);

    assert.equal((await call("/students/me/suggestions", { token: pending.token })).data.code, "VERIFICATION_PENDING");
    assert.equal((await call("/students/me/suggestions", { token: admin })).data.code, "STUDENTS_ONLY");
    assert.equal((await call("/students/me/suggestions")).status, 401);
  });
});
