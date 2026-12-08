/**
 * End-to-end tests for GET /sessions/for-you, on the test data of db/seed_for_you.sql (4 test students, 2 friendships,
 * sessions Test 1, 2 and 3), loaded at the start and removed at the end, so they also check what that file documents.
 * Loading and removing that data (and moving one session into the past) needs the owner role:
 *   TEST_DATABASE_URL=postgres://tanawar_app:...  TEST_OWNER_DATABASE_URL=postgres://tanawar_owner:...  npm test
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_OWNER_DATABASE_URL;
const AMINA = "209999000001";
const BILAL = "209999000002";
const CHAHRA = "209999000003";
const DRIS = "209999000004";

test(
  "sessions API: for you",
  { skip: !(url && ownerUrl) && "set TEST_DATABASE_URL and TEST_OWNER_DATABASE_URL to run" },
  async (t) => {
    process.env.DATABASE_URL = url;
    const { app } = await import("../src/app.js");
    const { pool } = await import("../src/db.js");
    const owner = new pg.Pool({ connectionString: ownerUrl, max: 1 });
    let server;
    await new Promise((resolve) => (server = app.listen(0, resolve)));
    const base = `http://localhost:${server.address().port}/api`;

    // The documented test data, as-is (the file is rerunnable: it deletes its own accounts first).
    await owner.query(await readFile(new URL("../db/seed_for_you.sql", import.meta.url), "utf8"));
    after(async () => {
      server.close();
      // Their profiles, friendships and sessions (including the ones created below) are deleted with them.
      await owner.query("delete from tanawar.users where matricule like '2099990000%'");
      await owner.end();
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
    const tokens = {};
    for (const m of [AMINA, BILAL, CHAHRA, DRIS]) tokens[m] = await login(m);

    const forYou = async (m) => {
      const res = await call("/sessions/for-you", { token: tokens[m] });
      assert.equal(res.status, 200);
      return res.data;
    };
    const allSessions = async (m) => (await call("/sessions", { token: tokens[m] })).data;
    // Only the Test sessions: the seed's own sessions are ranked in between, they are not what this checks.
    const testSessions = async (m) =>
      (await forYou(m)).filter((s) => /^Test \d$/.test(s.title)).map((s) => [s.title, s.score, s.reasons]);

    await t.test("each test student gets the documented order, scores and reasons", async () => {
      assert.deepEqual(await testSessions(AMINA), [
        ["Test 1", 8, ["Your module", "Level L3", "From a friend", "Spots available"]],
        ["Test 3", 3, ["Level L3", "Spots available"]],
        ["Test 2", 0, []], // nothing matches and it is full
      ]);
      assert.deepEqual(await testSessions(BILAL), [
        ["Test 3", 7, ["Your module", "Level L3", "Shares your modules", "Spots available"]],
        ["Test 2", 2, ["From a friend"]],
      ]);
      assert.deepEqual(await testSessions(CHAHRA), [
        ["Test 1", 3, ["From a friend", "Spots available"]],
        ["Test 3", 1, ["Spots available"]],
      ]);
      assert.deepEqual(await testSessions(DRIS), [
        ["Test 1", 2, ["Shares your modules", "Spots available"]],
        ["Test 2", 0, []], // he took its only seat: still listed, as joined
      ]);
    });

    await t.test("same fields as GET /sessions plus reasons and score, own sessions left out, best first", async () => {
      for (const m of [AMINA, BILAL, CHAHRA, DRIS]) {
        const list = await forYou(m);
        const scores = list.map((s) => s.score);
        assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
        assert.ok(!list.some((s) => s.myStatus === "host"));
      }
      const [first] = await forYou(BILAL);
      const same = (await allSessions(BILAL)).find((s) => s.id === first.id);
      assert.deepEqual(Object.keys(first).sort(), [...Object.keys(same), "reasons", "score"].sort());
      // Bilal hosts Test 1: it is in his GET /sessions, never in his For you.
      assert.ok((await allSessions(BILAL)).some((s) => s.title === "Test 1" && s.myStatus === "host"));
      assert.ok(!(await forYou(BILAL)).some((s) => s.title === "Test 1"));
    });

    await t.test("only open sessions: never pending, cancelled or over", async () => {
      const id = async (m) => (await owner.query("select id from tanawar.users where matricule = $1", [m])).rows[0].id;
      const [amina, chahra] = [await id(AMINA), await id(CHAHRA)];
      // Hosted by Chahra, BDD L3: Amina's module and level, so she would rank them high if they were listed.
      const insert = async (client, title, days) =>
        (
          await client.query(
            `insert into tanawar.study_sessions (host_id, module_id, level, type, visibility, title, description, mode, meeting_url,
                                                 starts_at, ends_at, seats)
             select $1, m.id, 'L3', 'scheduled', 'public', $2, 'For you exclusion test.', 'online', 'https://meet.google.com/x',
                    now() + make_interval(days => $3::int), now() + make_interval(days => $3::int) + interval '1 hour', 5
               from tanawar.modules m where m.code = 'BDD'
             returning id`,
            [chahra, title, days],
          )
        ).rows[0].id;

      const client = await owner.connect();
      try {
        await client.query("begin");
        // Pending: admin approval switched on for this one insert only, then off for the next ones, and back to the
        // database's own setting before the commit.
        const { require_session_approval: approvalWas } = (
          await client.query("select require_session_approval from tanawar.platform_settings")
        ).rows[0];
        await client.query("update tanawar.platform_settings set require_session_approval = true");
        await insert(client, "Excluded pending", 30);
        await client.query("update tanawar.platform_settings set require_session_approval = false");
        // Cancelled: Amina joined it, then the host deleted it.
        const cancelled = await insert(client, "Excluded cancelled", 31);
        await client.query("select tanawar.join_session($1, $2)", [cancelled, amina]);
        await client.query("select tanawar.cancel_session($1, $2)", [cancelled, chahra]);
        // Over: moved into the past (the triggers refuse past times, so they are off for this one update).
        const ended = await insert(client, "Excluded ended", 32);
        await client.query("alter table tanawar.study_sessions disable trigger user");
        await client.query(
          "update tanawar.study_sessions set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = $1",
          [ended],
        );
        await client.query("alter table tanawar.study_sessions enable trigger user");
        await client.query("update tanawar.platform_settings set require_session_approval = $1", [approvalWas]);
        await client.query("commit");
      } catch (err) {
        await client.query("rollback");
        throw err;
      } finally {
        client.release();
      }

      const excluded = (list) => list.map((s) => s.title).filter((title) => title.startsWith("Excluded")).sort();
      // GET /sessions still shows Amina the session that is over and the cancelled one she had joined...
      assert.deepEqual(excluded(await allSessions(AMINA)), ["Excluded cancelled", "Excluded ended"]);
      // ... and the host her pending one. For you shows none of them to anybody.
      assert.ok(excluded(await allSessions(CHAHRA)).includes("Excluded pending"));
      for (const m of [AMINA, BILAL, CHAHRA, DRIS]) assert.deepEqual(excluded(await forYou(m)), []);
    });

    await t.test("signed-in, approved students only", async () => {
      assert.equal((await call("/sessions/for-you")).status, 401);
      const admin = await call("/sessions/for-you", { token: await login("100000000001", "admin1234") });
      assert.deepEqual([admin.status, admin.data.code], [403, "STUDENTS_ONLY"]);
      const pending = await call("/sessions/for-you", { token: await login("202131012348") });
      assert.deepEqual([pending.status, pending.data.code], [403, "VERIFICATION_PENDING"]);
    });
  },
);
