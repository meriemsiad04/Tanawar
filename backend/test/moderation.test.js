/**
 * Moderation end to end: students report a student, a session or a resource (POST /reports); operators handle the
 * reports (/admin/reports and the session dialog), add internal notes on sessions, and review / remove resources
 * (/admin/resources). Needs a throwaway database with the migrations and seed.sql:  TEST_DATABASE_URL=postgres://... npm test
 * The notes check needs migration 009; without it the session dialog must say "not available" (notes: null).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("moderation API: reports, session notes, resources", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const sessions = [];

  const call = async (route, { token, body, method = body ? "POST" : "GET" } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: res.status === 204 ? null : await res.json().catch(() => null) };
  };
  const login = async (matricule, password = "demo1234") => (await call("/auth/login", { body: { matricule, password } })).data.token;
  const admin = await login("100000000001", "admin1234");
  const sara = await login("202131012345");
  const lina = await login("202131012347");
  const saraId = (await call("/auth/me", { token: sara })).data.id ?? (await call("/auth/me", { token: sara })).data.user?.id;
  const linaPublic = (await pool.query("select public_id from users where matricule = '202131012347'")).rows[0].public_id;
  const hasNotes = (await pool.query("select to_regclass('session_admin_notes') is not null as ok")).rows[0].ok;

  after(async () => {
    try {
      // Reports can't be deleted by the app role; the ones about the test sessions and resources go with them, and the
      // report about Lina was dismissed above (only open reports count toward the daily limit).
      await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [sessions]);
      await pool.query("update platform_settings set require_resource_approval = false");
    } finally {
      server.close();
      await pool.end();
    }
  });

  // A session hosted by Lina (days 300+ so it never overlaps with the other test files).
  const newSession = async (day) => {
    const res = await call("/sessions", {
      token: lina,
      body: {
        type: "scheduled", title: "Moderation test", description: "Reported in a test.", module: "Intelligence artificielle", level: "M1",
        seats: 5, duration: 60, startsAt: new Date(Date.now() + day * 86_400_000).toISOString(), mode: "online",
        meetingLink: "https://meet.google.com/abc-defg-hij",
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    sessions.push(res.data.id);
    return res.data;
  };
  const report = (body, token = sara) => call("/reports", { token, body });

  await t.test("a student reports another student; validation, duplicates and self-reports are refused", async () => {
    assert.equal((await report({ targetType: "student", targetId: linaPublic, reason: "nope" })).status, 422);
    assert.equal((await report({ targetType: "student", targetId: linaPublic, reason: "other", details: "short" })).status, 422);
    assert.equal((await report({ targetType: "student", targetId: "00000000-0000-4000-8000-000000000000", reason: "spam" })).data.code, "TARGET_NOT_FOUND");
    if (saraId) assert.equal((await report({ targetType: "student", targetId: saraId, reason: "spam" })).data.code, "CANNOT_REPORT_SELF");
    const ok = await report({ targetType: "student", targetId: linaPublic, reason: "harassment", details: "Rude messages in the chat." });
    assert.equal(ok.status, 201);
    assert.equal((await report({ targetType: "student", targetId: linaPublic, reason: "spam" })).data.code, "ALREADY_REPORTED");
    assert.equal((await call("/reports", { token: admin, body: { targetType: "student", targetId: linaPublic, reason: "spam" } })).status, 403, "students only");
  });

  await t.test("operators see the queue and resolve or dismiss a report once", async () => {
    assert.equal((await call("/admin/reports", { token: sara })).status, 403);
    const list = (await call("/admin/reports?status=open&type=student", { token: admin })).data;
    const mine = list.items.find((r) => r.target.id === linaPublic && r.reporter.fullName === "Sara Benali");
    assert.ok(mine, "the report is listed");
    assert.equal(mine.reason, "Harassment");
    assert.ok(list.counts.open >= 1);
    assert.equal((await call(`/admin/reports/${mine.id}/dismiss`, { token: admin, body: { note: "Checked: nothing wrong." } })).status, 204);
    assert.equal((await call(`/admin/reports/${mine.id}/resolve`, { token: admin, body: {} })).data.code, "INVALID_TRANSITION");
    const log = (await call("/admin/changelog?category=students&pageSize=1", { token: admin })).data.items[0];
    assert.equal(log.action, "report_dismissed");
  });

  await t.test("a reported session shows its reports and notes in the admin dialog", async () => {
    const s = await newSession(300);
    assert.equal((await report({ targetType: "session", targetId: s.id, reason: "inappropriate_content" })).status, 201);
    assert.equal((await report({ targetType: "session", targetId: s.id, reason: "spam" }, lina)).data.code, "CANNOT_REPORT_SELF", "not your own session");

    const listed = (await call("/admin/sessions?reported=true&pageSize=100", { token: admin })).data;
    assert.equal(listed.reportsAvailable, true);
    const row = listed.items.find((x) => x.id === s.id);
    assert.equal(row?.openReports, 1);

    let detail = (await call(`/admin/sessions/${s.id}`, { token: admin })).data;
    assert.equal(detail.reports.length, 1);
    assert.equal(detail.reports[0].status, "open");
    assert.equal((await call(`/admin/sessions/${s.id}/reports/${detail.reports[0].id}/resolve`, { token: admin, body: {} })).status, 204);
    detail = (await call(`/admin/sessions/${s.id}`, { token: admin })).data;
    assert.equal(detail.reports[0].status, "resolved");
    assert.equal(detail.reports[0].resolvedBy, "Admin Tanawar");

    if (hasNotes) {
      assert.equal((await call(`/admin/sessions/${s.id}/notes`, { token: admin, body: { text: "" } })).status, 422);
      const note = await call(`/admin/sessions/${s.id}/notes`, { token: admin, body: { text: "Host warned by e-mail." } });
      assert.equal(note.status, 201);
      assert.equal(note.data.by, "Admin Tanawar");
      assert.deepEqual((await call(`/admin/sessions/${s.id}`, { token: admin })).data.notes.map((n) => n.text), ["Host warned by e-mail."]);
    } else {
      assert.equal(detail.notes, null, "without migration 009 the dialog says notes are not available");
    }
  });

  await t.test("resources: waiting ones are approved or rejected; any can be removed", async () => {
    const s = await newSession(301);
    await pool.query("update platform_settings set require_resource_approval = true");
    const link = await call(`/sessions/${s.id}/resources`, { token: lina, body: { url: "https://example.com/notes", name: "Moderation notes" } });
    assert.equal(link.status, 201);
    const second = await call(`/sessions/${s.id}/resources`, { token: lina, body: { url: "https://example.com/other", name: "Moderation other" } });
    await pool.query("update platform_settings set require_resource_approval = false");

    const pending = (await call("/admin/resources?status=pending&q=Moderation", { token: admin })).data;
    assert.ok(pending.counts.pending >= 2);
    const item = pending.items.find((r) => r.id === link.data.id);
    assert.equal(item.uploader.id, linaPublic, "listed with its uploader");
    assert.equal(item.session.id, s.id);
    assert.equal(item.url, "https://example.com/notes");

    assert.equal((await call(`/admin/resources/${link.data.id}/reject`, { token: admin, body: { reason: "" } })).status, 422);
    assert.equal((await call(`/admin/resources/${link.data.id}/approve`, { token: admin, body: {} })).status, 204);
    assert.equal((await call(`/admin/resources/${link.data.id}/approve`, { token: admin, body: {} })).data.code, "INVALID_TRANSITION");
    assert.equal((await call(`/admin/resources/${second.data.id}/reject`, { token: admin, body: { reason: "Off topic." } })).status, 204);

    assert.equal((await report({ targetType: "resource", targetId: link.data.id, reason: "cheating", details: "Exam answers." })).status, 201);
    const reported = (await call("/admin/resources?reported=true", { token: admin })).data;
    assert.ok(reported.items.some((r) => r.id === link.data.id && r.openReports === 1));

    assert.equal((await call(`/admin/resources/${link.data.id}`, { token: admin, method: "DELETE", body: { reason: "short" } })).status, 422);
    assert.equal((await call(`/admin/resources/${link.data.id}`, { token: admin, method: "DELETE", body: { reason: "Shares exam answers." } })).status, 204);
    assert.equal((await call(`/admin/resources?q=${encodeURIComponent("Moderation notes")}`, { token: admin })).data.total, 0);
    assert.equal((await call(`/admin/resources/${link.data.id}/approve`, { token: sara, body: {} })).status, 403);
  });
});
