/**
 * End-to-end tests for the mutualFriends count of GET /students/me/suggestions, on the test data of
 * db/seed_for_you.sql (Amina-Bilal and Bilal-Chahra are friends), loaded at the start and removed at the end.
 * Loading that data and adding a friendship needs the owner role:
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
  "students API: mutual friends",
  { skip: !(url && ownerUrl) && "set TEST_DATABASE_URL and TEST_OWNER_DATABASE_URL to run" },
  async (t) => {
    process.env.DATABASE_URL = url;
    const { app } = await import("../src/app.js");
    const { pool } = await import("../src/db.js");
    const owner = new pg.Pool({ connectionString: ownerUrl, max: 1 });
    let server;
    await new Promise((resolve) => (server = app.listen(0, resolve)));
    const base = `http://localhost:${server.address().port}/api`;

    await owner.query(await readFile(new URL("../db/seed_for_you.sql", import.meta.url), "utf8"));
    after(async () => {
      server.close();
      // Their friendships (including the one added below) are deleted with them.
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
    const amina = await login(AMINA);
    const chahra = await login(CHAHRA);

    const suggestions = async (token) => {
      const res = await call("/students/me/suggestions", { token });
      assert.equal(res.status, 200);
      return res.data;
    };
    // The seed's own students are in the list too; this only looks at the test students.
    const find = (list, firstName) => {
      const found = list.filter((s) => s.fullName.split(" ")[0] === firstName);
      assert.equal(found.length, 1, `${firstName} should be suggested once`);
      return found[0];
    };
    const mutualOf = async (token, firstName) => find(await suggestions(token), firstName).mutualFriends;

    await t.test("a mutual friend is counted, both ways, and ranks the student higher", async () => {
      const list = await suggestions(amina);
      assert.equal(find(list, "Chahra").mutualFriends, 1); // Bilal
      assert.equal(find(list, "Dris").mutualFriends, 0);
      assert.ok(list.indexOf(find(list, "Chahra")) < list.indexOf(find(list, "Dris")), "Chahra before Dris");
      assert.equal(await mutualOf(chahra, "Amina"), 1);
    });

    await t.test("only accepted friendships count", async () => {
      await owner.query(
        `insert into tanawar.connections (requester_id, addressee_id, status)
         select b.id, d.id, 'pending' from tanawar.users b, tanawar.users d where b.matricule = $1 and d.matricule = $2`,
        [BILAL, DRIS]
      );
      assert.equal(await mutualOf(amina, "Dris"), 0, "a pending request is not a friendship");

      await owner.query(
        `update tanawar.connections set status = 'accepted', responded_at = now()
          where requester_id = (select id from tanawar.users where matricule = $1)
            and addressee_id = (select id from tanawar.users where matricule = $2)`,
        [BILAL, DRIS]
      );
      assert.equal(await mutualOf(amina, "Dris"), 1, "Bilal is now a friend of both");
      assert.equal(await mutualOf(amina, "Chahra"), 1);
    });
  }
);
