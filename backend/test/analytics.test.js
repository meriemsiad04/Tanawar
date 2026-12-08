/**
 * Analytics: figures read from the database, the period and its comparison, chart series, breakdowns, CSV exports, RBAC.
 * Needs a throwaway database with migrations 001-006 and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { start } from "./helpers.js";

const url = process.env.TEST_DATABASE_URL;
const DAY = 86_400_000;

test("analytics", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  const h = await start(t);
  const { call, pool, superToken } = h;
  const created = [];
  // One hook, so the cleanup runs before the pool is closed.
  after(async () => {
    await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [created]).catch(() => {});
    await h.close();
  });
  const { TIME_ZONE } = await import("../src/sessions/attendance.js");
  const localDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date(ms));
  const today = localDay(Date.now());
  const ago = (days) => localDay(Date.now() - days * DAY);

  const viewer = await h.operator(["analytics.view"]);
  const exporter = await h.operator(["analytics.view", "analytics.export"]);
  const nobody = await h.operator(["feedback.view"]);
  const sara = await h.login("202131012345", "demo1234");
  const yacine = await h.login("202131012346", "demo1234");
  const host = await h.login("202131012347", "demo1234");
  const get = (qs = "", token = viewer) => call(`/admin/analytics${qs}`, { token: token || undefined });

  await t.test("authentication and permissions", async () => {
    assert.equal((await get("", null)).status, 401);
    assert.equal((await get("", sara)).status, 403);
    assert.equal((await get("", nobody)).status, 403);
    assert.equal((await get("", viewer)).status, 200);
    assert.equal((await get("", superToken)).status, 200);
    assert.equal((await call("/admin/analytics/export", { token: viewer })).status, 403, "viewing is not exporting");
    assert.equal((await call("/admin/analytics/export", { token: nobody })).status, 403);
    assert.equal((await call("/admin/analytics/export", { token: exporter })).status, 200);
    assert.equal((await call("/admin/analytics/export")).status, 401);
  });

  await t.test("the period is validated", async () => {
    for (const qs of [
      `?from=2026-02-30&to=${today}`, `?from=yesterday`, `?to=nope`, `?from=${ago(0)}&to=${ago(3)}`,
      `?to=${localDay(Date.now() + 3 * DAY)}`, `?from=${ago(400)}&to=${today}`,
    ]) {
      const r = await get(qs);
      assert.equal(r.status, 422, qs);
      assert.ok(Object.keys(r.data.fields).length);
    }
    assert.equal((await get(`?from=${ago(365)}&to=${today}`)).status, 200, "366 days is the maximum");
  });

  await t.test("default: the last 30 days, one bucket per day, the previous period right before", async () => {
    const { data } = await get();
    assert.equal(data.range.to, today);
    assert.equal(data.range.days, 30);
    assert.equal(data.range.from, ago(29));
    assert.equal(data.range.previous.to, ago(30));
    assert.equal(data.range.previous.from, ago(59));
    assert.equal(data.range.granularity, "day");
    assert.equal(data.series.length, 30);
    assert.deepEqual(data.series.map((p) => p.date), data.series.map((p) => p.date).sort());
    assert.equal(data.series.at(-1).date, today);
    assert.equal(new Set(data.series.map((p) => p.date)).size, 30);
    for (const key of ["registrations", "sessionsHeld", "attendance", "resources", "studyHours", "activeStudents", "feedback"]) {
      assert.ok(Number.isFinite(data.metrics[key].value) && Number.isFinite(data.metrics[key].previous), key);
      assert.ok(data.series.every((p) => Number.isFinite(p[key]) && p[key] >= 0), key);
    }
    assert.ok(data.snapshot.totalStudents >= data.snapshot.verifiedStudents);
    assert.ok(typeof data.serverTime === "string");
    for (const k of ["registrationsByFaculty", "registrationsByLevel", "sessionsByStatus", "resourcesByKind", "feedbackByType", "feedbackByStatus", "topModules"]) {
      assert.ok(Array.isArray(data.breakdowns[k]), k);
    }
  });

  await t.test("longer periods are bucketed by week, then by month", async () => {
    const weekly = (await get(`?from=${ago(89)}&to=${today}`)).data;
    assert.equal(weekly.range.granularity, "week");
    assert.ok(weekly.series.length >= 13 && weekly.series.length <= 14);
    assert.ok(weekly.series.every((p) => new Date(`${p.date}T00:00:00Z`).getUTCDay() === 1), "weeks start on Monday");
    const monthly = (await get(`?from=${ago(364)}&to=${today}`)).data;
    assert.equal(monthly.range.granularity, "month");
    assert.ok(monthly.series.length >= 12 && monthly.series.length <= 13);
    assert.ok(monthly.series.every((p) => p.date.endsWith("-01")));
  });

  await t.test("figures match the tables", async () => {
    const { data } = await get(`?from=${ago(89)}&to=${today}`);
    const range = [data.range.from, data.range.to, TIME_ZONE];
    const one = async (sql) => Number((await pool.query(sql, range)).rows[0].n);
    const within = (c) => `${c} >= ($1::date)::timestamp at time zone $3 and ${c} < (($2::date) + 1)::timestamp at time zone $3`;
    assert.equal(data.metrics.registrations.value, await one(`select count(*) n from users u where u.role='student' and u.deleted_at is null and ${within("u.created_at")}`));
    assert.equal(data.metrics.resources.value, await one(`select count(*) n from resources r where r.status <> 'rejected' and ${within("r.created_at")}`));
    assert.equal(data.metrics.feedback.value, await one(`select count(*) n from feedback f where ${within("f.created_at")}`));
    assert.equal(data.snapshot.totalStudents, Number((await pool.query("select count(*) n from users where role='student' and deleted_at is null")).rows[0].n));
    assert.equal(data.snapshot.pendingVerifications, Number((await pool.query("select count(*) n from users where role='student' and deleted_at is null and verification_status='pending'")).rows[0].n));
    // The chart's points add up to the card.
    for (const key of ["registrations", "sessionsHeld", "attendance", "resources", "feedback"]) {
      assert.equal(data.series.reduce((n, p) => n + p[key], 0), data.metrics[key].value, key);
    }
    assert.ok(Math.abs(data.series.reduce((n, p) => n + p.studyHours, 0) - data.metrics.studyHours.value) < 0.15);
    assert.equal(data.breakdowns.registrationsByFaculty.reduce((n, r) => n + r.value, 0), data.metrics.registrations.value);
    assert.equal(data.breakdowns.feedbackByType.reduce((n, r) => n + r.value, 0), data.metrics.feedback.value);
    assert.equal(data.breakdowns.sessionsByStatus.reduce((n, r) => n + r.value, 0), await one(`select count(*) n from study_sessions s where ${within("s.created_at")}`));
    // The previous period is exactly what a request for those dates reports as current.
    const before = (await get(`?from=${data.range.previous.from}&to=${data.range.previous.to}`)).data;
    for (const key of Object.keys(data.metrics)) assert.equal(data.metrics[key].previous, before.metrics[key].value, key);
  });

  const newSession = async (title, day, hourUtc, joiners) => {
    const r = await call("/sessions", {
      token: host,
      body: {
        type: "scheduled", title, description: "Analytics test session.", module: "Algorithmique avancée", level: "L2", seats: 5,
        duration: 90, startsAt: new Date(Date.now() + (200 + created.length) * DAY).toISOString(), mode: "online",
        meetingLink: "https://meet.google.com/abc-defg-hij", visibility: "public",
      },
    });
    assert.equal(r.status, 201);
    created.push(r.data.id);
    for (const token of joiners) assert.equal((await call(`/sessions/${r.data.id}/join`, { token, method: "POST" })).status, 204);
    const start = new Date(`${day}T${hourUtc}:00:00Z`);
    // As if it had really happened then: created and joined shortly before it started.
    const { rows } = await pool.query(
      "update study_sessions set starts_at = $2, ends_at = $3, created_at = $4 where public_id = $1 returning id",
      [r.data.id, start, new Date(start.getTime() + 90 * 60_000), new Date(start.getTime() - 2 * 3600_000)],
    );
    await pool.query("update session_members set joined_at = $2 where session_id = $1", [rows[0].id, new Date(start.getTime() - 3600_000)]);
    return localDay(start);
  };

  await t.test("sessions held and attendance count what happened, and only that", async () => {
    const day = ago(4);
    const read = async () => (await get(`?from=${day}&to=${day}`)).data;
    const before = await read();
    assert.equal(before.series.length, 1);
    const dayA = await newSession(`T${h.run} Revision A`, day, "09", [sara, yacine]);
    assert.equal(dayA, day);
    await newSession(`T${h.run} Revision B`, day, "12", [sara]);
    // A future session and a cancelled one are not "held".
    const future = await call("/sessions", {
      token: host,
      body: { type: "scheduled", title: `T${h.run} Future`, description: "Not yet.", module: "Algorithmique avancée", level: "L2", seats: 5, duration: 90,
        startsAt: new Date(Date.now() + 300 * DAY).toISOString(), mode: "online", meetingLink: "https://meet.google.com/abc-defg-hij", visibility: "public" },
    });
    created.push(future.data.id);

    const after = await read();
    assert.equal(after.metrics.sessionsHeld.value, before.metrics.sessionsHeld.value + 2);
    assert.equal(after.metrics.attendance.value, before.metrics.attendance.value + 3);
    assert.equal(after.series[0].sessionsHeld, after.metrics.sessionsHeld.value);
    assert.ok(after.metrics.activeStudents.value >= 3, "Sara, Yacine and the host were active");
    assert.equal(after.metrics.sessionsCreated.value, before.metrics.sessionsCreated.value + 2, "created that day");
    const top = after.breakdowns.topModules.find((m) => m.name === "Algorithmique avancée");
    assert.ok(top && top.sessions >= 2 && top.attendance >= 3);
    assert.ok(after.breakdowns.topModules.length <= 8);
  });

  await t.test("new data shows up on the next request: a registration and a feedback message", async () => {
    const before = (await get()).data;
    const student = await h.student();
    const sent = await call("/feedback", { token: student.token, body: { type: "bug", subject: `=HYPERLINK("http://x") T${h.run}`, message: "A bug report with enough text." } });
    assert.equal(sent.status, 201);
    const after = (await get()).data;
    assert.equal(after.metrics.registrations.value, before.metrics.registrations.value + 1);
    assert.equal(after.metrics.feedback.value, before.metrics.feedback.value + 1);
    assert.equal(after.snapshot.openFeedback, before.snapshot.openFeedback + 1);
    assert.equal(after.snapshot.totalStudents, before.snapshot.totalStudents + 1);
    assert.equal(after.series.at(-1).registrations, before.series.at(-1).registrations + 1);
    assert.equal(after.series.at(-1).feedback, before.series.at(-1).feedback + 1);
    const type = (d) => d.breakdowns.feedbackByType.find((x) => x.label === "bug")?.value ?? 0;
    assert.equal(type(after), type(before) + 1);
  });

  await t.test("CSV exports", async () => {
    const day = ago(4);
    const exp = (dataset, qs = `from=${ago(29)}&to=${today}`) => call(`/admin/analytics/export?dataset=${dataset}&${qs}`, { token: exporter });
    assert.equal((await exp("nope")).status, 400);
    assert.equal((await exp("overview", "from=bad")).status, 422);

    const overview = await exp("overview");
    assert.equal(overview.status, 200);
    assert.match(overview.headers.get("content-type"), /^text\/csv/);
    assert.equal(overview.headers.get("content-disposition"), `attachment; filename="tanawar-overview-${ago(29)}_${today}.csv"`);
    const lines = overview.data.replace(/^﻿/, "").trim().split("\r\n");
    assert.equal(overview.data.charCodeAt(0), 0xfeff, "byte-order mark for Excel");
    assert.equal(lines[0], "Date,Registrations,Sessions held,Attendance,Resources shared,Study hours,Active students,Feedback received");
    assert.equal(lines.length, 31, "a header and one row per day");
    const api = (await get()).data;
    const sum = (i) => lines.slice(1).reduce((n, l) => n + Number(l.split(",")[i]), 0);
    assert.equal(sum(1), api.metrics.registrations.value);
    assert.equal(sum(3), api.metrics.attendance.value);

    const sessions = await exp("sessions", `from=${day}&to=${day}`);
    const rows = sessions.data.replace(/^﻿/, "").trim().split("\r\n");
    assert.equal(rows[0], "Date,Title,Module code,Module,Level,Mode,Type,Seats,Attendees");
    const a = rows.find((r) => r.includes("Revision A"));
    assert.ok(a && a.endsWith(",5,2"), a);

    const feedback = await exp("feedback");
    assert.ok(feedback.data.includes(`'=HYPERLINK`), "a formula in text is neutralised");
    assert.ok(!/(^|,)"?=HYPERLINK/m.test(feedback.data), "…and never starts a cell");
    assert.ok(!feedback.data.includes("A bug report with enough text"), "message text is not exported");
    assert.ok(!/matricule/i.test(feedback.data.split("\r\n")[0]));

    const breakdowns = await exp("breakdowns");
    assert.ok(breakdowns.data.includes("Registrations by faculty,"));
    assert.ok(breakdowns.data.includes("Sessions held by module,"));

    const log = await call(`/admin/changelog?category=analytics&pageSize=100`, { token: superToken });
    const exported = log.data.items.filter((e) => e.action === "analytics_exported");
    assert.ok(exported.length >= 4, "every export is recorded");
    assert.ok(exported.some((e) => e.target.id === "sessions" && e.target.label.includes(day)));
  });
});
