/**
 * End-to-end tests for PUT /students/me/profile.
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("students API: profile", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const uploads = await mkdtemp(path.join(os.tmpdir(), "tanawar-profile-"));
  process.env.UPLOAD_DIR = uploads;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  after(async () => {
    server.close();
    await pool.end();
    await rm(uploads, { recursive: true, force: true });
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const login = async (matricule) => (await call("/auth/login", { method: "POST", body: { matricule, password: "demo1234" } })).data.token;
  const put = (body, token) => call("/students/me/profile", { method: "PUT", body, token });
  const avatars = () => readdir(path.join(uploads, "avatars")).catch(() => []);
  // Bytes that start like a JPEG; big enough to exceed the API's usual 20 kb body limit.
  const picture = (fill, size = 60_000) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size, fill)]).toString("base64")}`;

  const sara = await login("202131012345");
  const yacine = await login("202131012346");
  const valid = {
    fullName: "  Sara   Benali ",
    major: "Informatique",
    level: "L3",
    birthdate: "2004-03-17",
    bio: " I like databases. ",
    strongModules: ["Réseaux", "Bases de données"],
    avatarUrl: picture(1),
  };

  await t.test("saves the signed-in student's profile and returns it", async () => {
    const other = (await pool.query("select p.* from user_profiles p join users u on u.id = p.user_id where u.matricule = '202131012346'")).rows[0];
    const { status, data } = await put({ ...valid, id: "someone-else", userId: 1 }, sara);
    assert.equal(status, 200);
    const { memberSince, ...rest } = data;
    assert.match(memberSince, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(rest, { ...valid, fullName: "Sara Benali", bio: "I like databases." });
    assert.equal((await avatars()).length, 1);

    const me = (await call("/auth/me", { token: sara })).data;
    const user = me.user ?? me;
    assert.equal(user.field, "Informatique");
    assert.equal(user.profileCompleted, true);
    const after = (await pool.query("select p.* from user_profiles p join users u on u.id = p.user_id where u.matricule = '202131012346'")).rows[0];
    assert.deepEqual(after, other);
  });

  await t.test("creates the profile of a student who has none yet", async () => {
    await pool.query("delete from user_profiles where user_id = (select id from users where matricule = '202131012346')");
    const { status, data } = await put({ ...valid, fullName: "Yacine Kaci", birthdate: null, bio: "", strongModules: [], avatarUrl: null }, yacine);
    assert.equal(status, 200);
    assert.deepEqual([data.birthdate, data.bio, data.strongModules, data.avatarUrl], [null, "", [], null]);
  });

  await t.test("keeps, replaces and removes the picture", async () => {
    const first = await avatars();
    await put(valid, sara); // same picture sent back
    assert.deepEqual(await avatars(), first);
    const { avatarUrl, ...withoutAvatar } = valid;
    assert.equal((await put(withoutAvatar, sara)).data.avatarUrl, avatarUrl);
    assert.equal((await put({ ...valid, avatarUrl: picture(2) }, sara)).data.avatarUrl, picture(2));
    assert.equal((await avatars()).length, 1);
    assert.notDeepEqual(await avatars(), first);
    assert.equal((await put({ ...valid, avatarUrl: null }, sara)).data.avatarUrl, null);
    assert.equal((await avatars()).length, 0);
  });

  await t.test("refuses bad fields and changes nothing", async () => {
    await put(valid, sara);
    const stored = await avatars();
    const cases = [
      ["fullName", "Sara"],
      ["fullName", "x ".repeat(60)],
      ["major", ""],
      ["major", "Alchimie"],
      ["level", "L9"],
      ["birthdate", "2004-02-31"],
      ["birthdate", "2020-01-01"],
      ["birthdate", "1900-01-01"],
      ["bio", "a".repeat(301)],
      ["bio", 5],
      ["strongModules", "Réseaux"],
      ["strongModules", ["Unknown module"]],
      ["strongModules", Array.from({ length: 9 }, (_, i) => `m${i}`)],
      ["avatarUrl", "https://example.com/me.jpg"],
      ["avatarUrl", `data:image/jpeg;base64,${Buffer.from("<script>").toString("base64")}`],
      ["avatarUrl", picture(3, 210_000)],
    ];
    for (const [field, value] of cases) {
      const { status, data } = await put({ ...valid, fullName: "Changed Name", avatarUrl: picture(4), [field]: value }, sara);
      assert.equal(status, 422, `${field}: ${JSON.stringify(value).slice(0, 60)}`);
      assert.ok(data.fields[field], field);
    }
    const row = (await pool.query("select full_name from users where matricule = '202131012345'")).rows[0];
    assert.equal(row.full_name, "Sara Benali");
    assert.deepEqual(await avatars(), stored);
  });

  await t.test("needs a signed-in, approved student", async () => {
    assert.equal((await put(valid)).status, 401);
    assert.equal((await put(valid, "not-a-token")).status, 401);
    const omar = await login("202131012348"); // pending
    const { status, data } = await put(valid, omar);
    assert.equal(status, 403);
    assert.equal(data.code, "VERIFICATION_PENDING");
  });

  await t.test("concurrent saves both succeed", async () => {
    const results = await Promise.all([put(valid, sara), put({ ...valid, strongModules: ["Compilation"] }, sara)]);
    assert.deepEqual(results.map((r) => r.status), [200, 200]);
    assert.equal((await avatars()).length, 1);
  });
});
