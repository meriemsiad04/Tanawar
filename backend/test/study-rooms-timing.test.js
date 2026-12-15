/**
 * Study With Me timing rules (docs/study-with-me.md, "Timing rules") against a real database: idempotent join,
 * switching rooms, refresh under 90 s, expiry at the LAST heartbeat, late heartbeat refused, leaving an expired
 * sitting, concurrent joins, stats split at midnight in Africa/Algiers, streaks, and archiving.
 *
 * No test waits on real time. The triggers (rightly) force every sitting time to now() and the API role cannot get
 * around them, so the test moves sittings into the past as tanawar_owner, with the triggers of ONE table switched off
 * inside one short transaction (one table per transaction, so it can never deadlock with the other test file).
 *   TEST_DATABASE_URL=postgres://tanawar_app:...@localhost:5432/tanawar_test \
 *   TEST_OWNER_DATABASE_URL=postgres://tanawar_owner:...@localhost:5432/tanawar_test  npm test
 * Sara (202131012345) owns the rooms and Yacine (202131012346) studies; study-rooms.test.js uses Lina.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
const ownerUrl = process.env.TEST_OWNER_DATABASE_URL;
const SARA = "202131012345";
const YACINE = "202131012346";

test(
  "study rooms timing rules",
  { skip: !(url && ownerUrl) && "set TEST_DATABASE_URL and TEST_OWNER_DATABASE_URL to run" },
  async (t) => {
    process.env.DATABASE_URL = url;
    const { app } = await import("../src/app.js");
    const { pool } = await import("../src/db.js");
    const { archiveIdleStudyRooms, expireStaleSittings } = await import("../src/studyRooms/jobs.js");
    const owner = new pg.Pool({ connectionString: ownerUrl, max: 1 });
    let server;
    await new Promise((resolve) => (server = app.listen(0, resolve)));
    const base = `http://localhost:${server.address().port}/api`;

    /** One statement as tanawar_owner with the user triggers of `table` switched off, in one short transaction. */
    async function withTriggersOff(table, sql, params = []) {
      if (!["study_sittings", "study_rooms"].includes(table)) throw new Error(`unexpected table ${table}`);
      const client = await owner.connect();
      try {
        await client.query("begin");
        await client.query(`alter table ${table} disable trigger user`);
        const { rows } = await client.query(sql, params);
        await client.query(`alter table ${table} enable trigger user`);
        await client.query("commit");
        return rows;
      } catch (err) {
        await client.query("rollback"); // also switches the triggers back on: DDL is transactional in PostgreSQL
        throw err;
      } finally {
        client.release();
      }
    }

    const userId = async (matricule) => (await pool.query("select id from users where matricule = $1", [matricule])).rows[0].id;
    const sara = await userId(SARA);
    const yacine = await userId(YACINE);

    // Start clean and finish clean: Sara's rooms (with every sitting in them) and any other sitting of these two.
    const cleanUp = async () => {
      await owner.query("delete from study_sittings where student_id = any($1::bigint[])", [[sara, yacine]]);
      await owner.query("delete from study_rooms where created_by = $1", [sara]);
    };
    await cleanUp();
    after(async () => {
      server.close();
      await cleanUp();
      await owner.end();
      await pool.end();
    });

    const call = async (route, token, method = "GET", body) => {
      const res = await fetch(base + route, {
        method,
        headers: { ...(body && { "Content-Type": "application/json" }), Authorization: `Bearer ${token}` },
        body: body && JSON.stringify(body),
      });
      return { status: res.status, data: await res.json().catch(() => null) };
    };
    const login = async (matricule) =>
      (await call("/auth/login", "", "POST", { matricule, password: "demo1234" })).data.token;
    const saraToken = await login(SARA);
    const yacineToken = await login(YACINE);
    const { rows: [{ name: moduleName }] } = await pool.query("select name from modules where code = 'BDD'");

    const newRoom = async (title) => (await call("/study-rooms", saraToken, "POST", { title, module: moduleName })).data.room.id;
    const roomPk = async (publicId) => (await pool.query("select id from study_rooms where public_id = $1", [publicId])).rows[0].id;
    const join = (room) => call(`/study-rooms/${room}/join`, yacineToken, "POST");
    const heartbeat = (room) => call(`/study-rooms/${room}/heartbeat`, yacineToken, "POST");
    /** Stored sittings of a student, oldest first; in one room, or everywhere when room is null. */
    const sittingsOf = async (student, room = null) =>
      (
        await pool.query(
          `select id, end_reason, left_at, last_heartbeat_at from study_sittings
            where student_id = $1 and ($2::bigint is null or room_id = $2) order by id`,
          [student, room],
        )
      ).rows;
    /** Moves the student's open sitting in `room` into the past: joined `joinedAgo` s ago, last heartbeat `beatAgo` s ago. */
    const backdate = (student, room, joinedAgo, beatAgo) =>
      withTriggersOff(
        "study_sittings",
        `update study_sittings
            set joined_at = now() - make_interval(secs => $3::float8),
                last_heartbeat_at = now() - make_interval(secs => $4::float8)
          where student_id = $1 and room_id = $2 and left_at is null
         returning last_heartbeat_at`,
        [student, room, joinedAgo, beatAgo],
      );

    const A = await newRoom("Timing A");
    const B = await newRoom("Timing B");
    const C = await newRoom("Timing C");
    const [pkA, pkB, pkC] = [await roomPk(A), await roomPk(B), await roomPk(C)];

    await t.test("joining the room you are in keeps the same sitting", async () => {
      assert.equal((await join(A)).status, 200);
      await backdate(yacine, pkA, 120, 30); // 2 min in, last heartbeat 30 s ago: still there
      const again = await join(A);
      assert.equal(again.data.me.inRoom, true);
      const s = again.data.me.sittingSeconds;
      assert.ok(s >= 120 && s < 130, `the sitting went on (sittingSeconds = ${s}), it did not restart`);
      const rows = await sittingsOf(yacine, pkA);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].left_at, null);
    });

    await t.test("joining another room ends the first sitting as switched", async () => {
      const res = await join(B);
      assert.equal(res.data.me.inRoom, true);
      const [inA] = await sittingsOf(yacine, pkA);
      assert.equal(inA.end_reason, "switched");
      assert.notEqual(inA.left_at, null);
      assert.equal((await sittingsOf(yacine)).filter((s) => s.left_at === null).length, 1);
      const roomA = await call(`/study-rooms/${A}`, yacineToken);
      assert.equal(roomA.data.me.inRoom, false);
      assert.ok(roomA.data.me.seconds >= 120, "time studied in A is kept");
    });

    await t.test("silent for less than 90 s (refresh, network drop): still in the room", async () => {
      await backdate(yacine, pkB, 300, 80);
      const room = await call(`/study-rooms/${B}`, yacineToken);
      assert.equal(room.data.me.inRoom, true);
      assert.ok(room.data.me.sittingSeconds >= 300);
      assert.equal((await heartbeat(B)).status, 200);
    });

    await t.test("silent for 90 s: the sitting ends at its LAST heartbeat and a late heartbeat cannot revive it", async () => {
      const [{ last_heartbeat_at: lastBeat }] = await backdate(yacine, pkB, 600, 200);

      // The API applies the rule at once, before any job runs: 400 s credited (joined -> last heartbeat), not 600.
      const room = await call(`/study-rooms/${B}`, yacineToken);
      assert.deepEqual(room.data.me, { inRoom: false, seconds: 400, sittingSeconds: 0 });
      const me = room.data.participants.find((p) => p.fullName === "Yacine Kaci");
      assert.equal(me.lastSeenAt, lastBeat.toISOString());
      assert.equal((await call("/study-rooms", yacineToken)).data.myActiveRoomId, null);

      const late = await heartbeat(B);
      assert.deepEqual([late.status, late.data.code], [409, "NOT_IN_ROOM"]);
      assert.equal((await sittingsOf(yacine, pkB))[0].left_at, null, "the late heartbeat changed nothing");

      // The 30 s job then stores exactly what the API already showed.
      assert.ok((await expireStaleSittings()) >= 1);
      const [stored] = await sittingsOf(yacine, pkB);
      assert.equal(stored.end_reason, "timeout");
      assert.equal(stored.left_at.getTime(), lastBeat.getTime());
      assert.equal((await heartbeat(B)).status, 409);
    });

    await t.test("leaving an expired sitting stores timeout at the last heartbeat", async () => {
      assert.equal((await join(A)).status, 200); // a new sitting in A
      const [{ last_heartbeat_at: lastBeat }] = await backdate(yacine, pkA, 500, 100);
      const left = await call(`/study-rooms/${A}/leave`, yacineToken, "POST");
      assert.equal(left.data.me.inRoom, false);
      const last = (await sittingsOf(yacine, pkA)).at(-1);
      assert.equal(last.end_reason, "timeout");
      assert.equal(last.left_at.getTime(), lastBeat.getTime());
    });

    await t.test("20 joins at the same time leave exactly one open sitting", async () => {
      const results = await Promise.all(Array.from({ length: 20 }, (_, i) => join(i % 2 ? A : B)));
      assert.deepEqual([...new Set(results.map((r) => r.status))], [200]);
      assert.equal((await sittingsOf(yacine)).filter((s) => s.left_at === null).length, 1);
    });

    await t.test("stats split a sitting at midnight in Africa/Algiers", async () => {
      // d0 = today 00:00 in Algiers. Sara: 23:50 -> 00:10 across the night before yesterday (600 s on each day),
      // plus 30 min yesterday at 10:00. Expected per day: day before yesterday 600, yesterday 2400, today 0.
      await withTriggersOff(
        "study_sittings",
        `with d0 as (select date_trunc('day', now() at time zone 'Africa/Algiers') at time zone 'Africa/Algiers' as t)
         insert into study_sittings (room_id, student_id, joined_at, last_heartbeat_at, left_at, end_reason)
         select $1, $2, v.j, v.l, v.l, 'left'::sitting_end_reason
           from d0, lateral (values (d0.t - interval '1 day 10 minutes', d0.t - interval '1 day' + interval '10 minutes'),
                                    (d0.t - interval '14 hours',         d0.t - interval '13 hours 30 minutes')) as v(j, l)`,
        [pkC, sara],
      );
      const s = (await call("/study-rooms/me/stats", saraToken)).data;
      assert.deepEqual(s.last7.slice(-3).map((d) => d.seconds), [600, 2400, 0]);
      assert.deepEqual(
        { today: s.todaySeconds, total: s.totalSeconds, longest: s.longestSittingSeconds, best: s.bestDaySeconds,
          sittings: s.sittings, streak: s.streakDays, active: s.active },
        { today: 0, total: 3000, longest: 1800, best: 2400, sittings: 2, streak: 2, active: null }, // streak ends yesterday
      );
      const { rows: [{ monday }] } = await pool.query(
        `select to_char(date_trunc('week', (now() at time zone 'Africa/Algiers')::date), 'YYYY-MM-DD') as monday`,
      );
      assert.equal(s.weekSeconds, s.last7.filter((d) => d.date >= monday).reduce((n, d) => n + d.seconds, 0));
    });

    await t.test("the streak includes today once today has 60 s", async (tt) => {
      const { rows: [{ ok }] } = await pool.query(
        `select now() - (date_trunc('day', now() at time zone 'Africa/Algiers') at time zone 'Africa/Algiers')
                > interval '2 minutes' as ok`,
      );
      if (!ok) return tt.skip("less than 2 minutes after midnight in Algiers");
      await withTriggersOff(
        "study_sittings",
        `insert into study_sittings (room_id, student_id, joined_at, last_heartbeat_at, left_at, end_reason)
         values ($1, $2, now() - interval '90 seconds', now() - interval '20 seconds', now() - interval '20 seconds', 'left')`,
        [pkC, sara],
      );
      const s = (await call("/study-rooms/me/stats", saraToken)).data;
      assert.deepEqual([s.todaySeconds, s.streakDays], [70, 3]);
    });

    await t.test("a room idle for 24 h is hidden at once and archived by the job", async () => {
      const insertRoom = (title) =>
        withTriggersOff(
          "study_rooms",
          `insert into study_rooms (title, module_id, created_by, created_at)
           values ($1, (select id from modules where code = 'BDD'), $2, now() - interval '30 hours') returning id, public_id`,
          [title, sara],
        );
      const [idle] = await insertRoom("Timing idle");
      const [recent] = await insertRoom("Timing recent");
      await withTriggersOff(
        "study_sittings",
        `insert into study_sittings (room_id, student_id, joined_at, last_heartbeat_at, left_at, end_reason) values
           ($1, $3, now() - interval '26 hours', now() - interval '25 hours', now() - interval '25 hours', 'left'),
           ($2, $3, now() - interval '2 hours',  now() - interval '1 hour',   now() - interval '1 hour',   'left')`,
        [idle.id, recent.id, yacine],
      );

      const listed = (await call("/study-rooms", yacineToken)).data.rooms.map((r) => r.id);
      assert.ok(!listed.includes(idle.public_id), "last studied 25 h ago: not listed");
      assert.ok(listed.includes(recent.public_id), "studied 1 h ago: listed");
      assert.equal((await call(`/study-rooms/${idle.public_id}`, yacineToken)).data.code, "ROOM_NOT_FOUND");
      assert.equal((await join(idle.public_id)).status, 404);

      await archiveIdleStudyRooms();
      const { rows } = await pool.query(
        "select id, archived_at is not null as archived from study_rooms where id = any($1::bigint[])",
        [[idle.id, recent.id]],
      );
      const archived = Object.fromEntries(rows.map((r) => [String(r.id), r.archived]));
      assert.deepEqual([archived[String(idle.id)], archived[String(recent.id)]], [true, false]);
    });
  },
);
