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
  // Sara's and Yacine's seed profiles are used by other test files (their modules in students.test.js):
  // saved here, put back in after(), so this file leaves the database as it found it.
  const SEED_STUDENTS = ["202131012345", "202131012346"];
  const savedProfiles = (
    await pool.query(
      `select u.id, u.full_name, row_to_json(p) as profile,
              coalesce((select json_agg(json_build_object('position', sm.position, 'module_id', sm.module_id))
                          from user_strong_modules sm where sm.user_id = u.id), '[]') as modules
         from users u left join user_profiles p on p.user_id = u.id
        where u.matricule = any($1)`,
      [SEED_STUDENTS],
    )
  ).rows;
  after(async () => {
    for (const s of savedProfiles) {
      await pool.query("update users set full_name = $2 where id = $1", [s.id, s.full_name]);
      if (s.profile) {
        await pool.query(
          `insert into user_profiles (user_id, department_id, level, birthdate, bio, avatar_key) values ($1, $2, $3, $4, $5, $6)
           on conflict (user_id) do update set department_id = excluded.department_id, level = excluded.level,
             birthdate = excluded.birthdate, bio = excluded.bio, avatar_key = excluded.avatar_key`,
          [s.id, s.profile.department_id, s.profile.level, s.profile.birthdate, s.profile.bio, s.profile.avatar_key],
        );
      }
      await pool.query("delete from user_strong_modules where user_id = $1", [s.id]);
      for (const m of s.modules) {
        await pool.query("insert into user_strong_modules (user_id, position, module_id) values ($1, $2, $3)", [s.id, m.position, m.module_id]);
      }
    }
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
    const { status, data } = await put({ ...valid, spokenLanguages: [], id: "someone-else", userId: 1 }, sara);
    assert.equal(status, 200);
    const { memberSince, ...rest } = data;
    assert.match(memberSince, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(rest, { ...valid, spokenLanguages: [], fullName: "Sara Benali", bio: "I like databases." });
    assert.equal((await avatars()).length, 1);

    const me = (await call("/auth/me", { token: sara })).data;
    const user = me.user ?? me;
    assert.equal(user.field, "Informatique");
    assert.equal(user.profileCompleted, true);
    const after = (await pool.query("select p.* from user_profiles p join users u on u.id = p.user_id where u.matricule = '202131012346'")).rows[0];
    assert.deepEqual(after, other);
  });

  await t.test("GET returns the saved profile; spoken languages are saved, deduplicated and kept when absent", async () => {
    try {
    const saved = await put({ ...valid, spokenLanguages: [" Arabic ", "French", "arabic", "English"] }, sara);
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.spokenLanguages, ["Arabic", "French", "English"]);
    const kept = await put({ ...valid }, sara); // an older client that doesn't send them
    assert.deepEqual(kept.data.spokenLanguages, ["Arabic", "French", "English"]);
    const got = await call("/students/me/profile", { token: sara });
    assert.equal(got.status, 200);
    assert.deepEqual(got.data, kept.data);
    const tooMany = await put({ ...valid, spokenLanguages: Array.from({ length: 9 }, (_, i) => `Language ${i}`) }, sara);
    assert.equal(tooMany.status, 422);
    assert.ok(tooMany.data.fields.spokenLanguages);
    } finally {
      await put({ ...valid, spokenLanguages: [] }, sara);
    }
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
