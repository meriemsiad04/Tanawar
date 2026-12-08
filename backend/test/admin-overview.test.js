/**
 * The admin overview and navbar counts, against a real database that has the migrations and seed.sql applied:
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("admin API: overview", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  after(async () => {
    server.close();
    await pool.end();
  });

  const call = async (route, { token, body } = {}) => {
    const res = await fetch(base + route, {
      method: body ? "POST" : "GET",
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const login = async (matricule, password) => (await call("/auth/login", { body: { matricule, password } })).data.token;

  const admin = await login("100000000001", "admin1234");
  const student = await login("202131012345", "demo1234");

  await t.test("admins only", async () => {
    for (const route of ["/admin/overview", "/admin/counts", "/admin/notifications"]) {
      assert.equal((await call(route)).status, 401);
      assert.equal((await call(route, { token: student })).status, 403);
    }
  });

  await t.test("counts what students did; null (not 0) where there is no reports API yet", async () => {
    const { status, data } = await call("/admin/overview?days=7", { token: admin });
    assert.equal(status, 200);
    assert.ok(data.stats.totalStudents >= data.stats.verifiedStudents + data.stats.pendingVerifications);
    assert.equal(data.stats.pendingVerifications, data.tasks.verifications.total);
    assert.ok(data.tasks.verifications.items.some((i) => i.meta.includes("202131012348"))); // Omar, pending in seed.sql
    assert.equal(data.stats.unresolvedReports, null);
    assert.ok(Number.isInteger(data.stats.studyParticipants) && data.stats.studyParticipants >= 0);
    assert.ok(data.series.studyHours.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date) && p.value >= 0));
    assert.equal(data.tasks.reports, null);
    assert.ok(data.activity.length <= 12);

    const counts = await call("/admin/counts", { token: admin });
    assert.deepEqual(counts.data, {
      pendingVerifications: data.stats.pendingVerifications,
      pendingSessionApprovals: data.stats.pendingSessionApprovals,
      unresolvedReports: null,
    });
  });

  await t.test("notifications: newest first, only the types the bell knows", async () => {
    const { status, data } = await call("/admin/notifications", { token: admin });
    assert.equal(status, 200);
    assert.ok(data.length > 0 && data.length <= 30);
    assert.ok(data.every((n) => ["registration", "resubmission", "sessionRequest", "session"].includes(n.type)));
    assert.deepEqual(data.map((n) => n.at), data.map((n) => n.at).sort().reverse());
  });

  await t.test("only the three periods the page offers", async () => {
    assert.equal((await call("/admin/overview?days=5", { token: admin })).status, 400);
  });
});
