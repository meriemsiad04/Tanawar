/**
 * Announcements: create / edit / publish / unpublish / delete, audiences, expiry, the student feed and RBAC.
 * Needs a throwaway database with migrations 001-006 and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { start } from "./helpers.js";

const url = process.env.TEST_DATABASE_URL;

test("announcements", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  const h = await start(t);
  const { call, pool, superToken } = h;

  const sara = await h.login("202131012345", "demo1234"); // L3, faculty INELEC
  const lina = await h.login("202131012347", "demo1234"); // M1, faculty INELEC
  const pendingStudent = await h.login("202131012348", "demo1234");
  const viewer = await h.operator(["announcements.view"]);
  const manager = await h.operator(["announcements.manage"]); // requires view
  const nobody = await h.operator(["students.view"]);
  const [inelec, other] = [
    Number((await pool.query("select id from faculties where name = 'INELEC'")).rows[0].id),
    Number((await pool.query("select id from faculties where name <> 'INELEC' order by id limit 1")).rows[0].id),
  ];

  const tag = `T${h.run}`;
  const make = (over = {}) => ({
    title: `${tag} Exam timetable`, body: "The exam timetable is online.", category: "academic", priority: "normal",
    audience: { facultyId: null, levels: [] }, expiresAt: null, ...over,
  });
  const feed = async (token) => (await call("/announcements", { token })).data.filter((a) => a.title.startsWith(tag));
  const ids = [];

  await t.test("authentication and permissions", async () => {
    assert.equal((await call("/admin/announcements")).status, 401);
    assert.equal((await call("/announcements")).status, 401);
    assert.equal((await call("/admin/announcements", { token: sara })).status, 403, "students are not operators");
    assert.equal((await call("/admin/announcements", { token: nobody })).status, 403);
    assert.equal((await call("/announcements", { token: superToken })).status, 403, "the student feed is for students");
    assert.equal((await call("/announcements", { token: pendingStudent })).data.code, "VERIFICATION_PENDING");
    assert.equal((await call("/admin/announcements", { token: viewer })).status, 200);
    assert.equal((await call("/admin/announcements", { token: viewer, body: make() })).status, 403, "view alone can't create");
    const created = await call("/admin/announcements", { token: manager, body: make({ title: `${tag} by manager` }) });
    assert.equal(created.status, 201, "manage implies view");
    ids.push(created.data.id);
  });

  await t.test("validation", async () => {
    const post = (over) => call("/admin/announcements", { token: superToken, body: make(over) });
    for (const over of [
      { title: "ab" }, { title: "x".repeat(121) }, { body: "  " }, { body: "x".repeat(2001) },
      { category: "nope" }, { priority: "nope" }, { expiresAt: "not a date" },
      { expiresAt: new Date(Date.now() - 3600_000).toISOString() },
      { audience: { facultyId: 999999, levels: [] } }, { audience: { facultyId: null, levels: ["Z9"] } },
    ]) {
      const r = await post(over);
      assert.equal(r.status, 422, JSON.stringify(over));
      assert.ok(Object.keys(r.data.fields).length);
    }
    assert.equal((await call("/admin/announcements/not-a-uuid", { token: superToken, method: "DELETE" })).status, 404);
    assert.equal((await call("/admin/announcements/00000000-0000-4000-8000-000000000000/publish", { token: superToken, method: "POST" })).status, 404);
    assert.equal((await call("/admin/announcements?state=bogus", { token: superToken })).status, 400);
  });

  let a;
  await t.test("a draft is hidden from students until it is published", async () => {
    const r = await call("/admin/announcements", { token: superToken, body: make() });
    assert.equal(r.status, 201);
    a = r.data;
    ids.push(a.id);
    assert.equal(a.state, "draft");
    assert.ok(a.reach >= 3, "reach counts the active students the audience matches");
    assert.equal((await feed(sara)).length, 0);

    const pub = await call(`/admin/announcements/${a.id}/publish`, { token: superToken, method: "POST" });
    assert.equal(pub.status, 200);
    assert.equal(pub.data.state, "live");
    assert.ok(pub.data.publishedAt);
    const seen = await feed(sara);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].title, a.title);
    assert.equal((await call(`/admin/announcements/${a.id}/publish`, { token: superToken, method: "POST" })).data.code, "INVALID_TRANSITION");
  });

  await t.test("editing a live announcement updates what students see", async () => {
    const r = await call(`/admin/announcements/${a.id}`, { token: superToken, method: "PATCH", body: { priority: "urgent", body: "Updated text." } });
    assert.equal(r.status, 200);
    assert.equal(r.data.priority, "urgent");
    const [seen] = await feed(sara);
    assert.equal(seen.priority, "urgent");
    assert.equal(seen.body, "Updated text.");
    assert.equal((await call(`/admin/announcements/${a.id}`, { token: superToken, method: "PATCH", body: { title: "" } })).status, 422);
    assert.equal((await call(`/admin/announcements/${a.id}`, { token: superToken, method: "PATCH", body: {} })).status, 422);
  });

  await t.test("audiences: by level and by faculty", async () => {
    const m1 = await call("/admin/announcements", { token: superToken, body: make({ title: `${tag} M1 only`, audience: { facultyId: null, levels: ["M1", "M2"] }, publish: true }) });
    const wrongFaculty = await call("/admin/announcements", { token: superToken, body: make({ title: `${tag} other faculty`, audience: { facultyId: other, levels: [] }, publish: true }) });
    const exact = await call("/admin/announcements", { token: superToken, body: make({ title: `${tag} INELEC L3`, audience: { facultyId: inelec, levels: ["L3"] }, publish: true }) });
    ids.push(m1.data.id, wrongFaculty.data.id, exact.data.id);
    const titles = async (token) => (await feed(token)).map((x) => x.title).sort();
    assert.deepEqual(await titles(sara), [a.title, `${tag} INELEC L3`].sort());
    assert.deepEqual(await titles(lina), [a.title, `${tag} M1 only`].sort());
    assert.ok(exact.data.reach >= 2 && exact.data.reach < m1.data.reach + 10);
    // Priority first: the urgent one leads the feed.
    assert.equal((await feed(sara))[0].title, a.title);
  });

  await t.test("expiry: an expired announcement leaves the student feed without anyone running a job", async () => {
    const soon = await call("/admin/announcements", { token: superToken, body: make({ title: `${tag} expiring`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), publish: true }) });
    assert.equal(soon.status, 201);
    ids.push(soon.data.id);
    assert.ok((await feed(sara)).some((x) => x.title.endsWith("expiring")));
    await pool.query("update announcements set expires_at = now() - interval '1 minute', published_at = now() - interval '2 hours' where public_id = $1", [soon.data.id]);
    assert.ok(!(await feed(sara)).some((x) => x.title.endsWith("expiring")));
    const list = await call(`/admin/announcements?state=expired&q=${tag}`, { token: superToken });
    assert.deepEqual(list.data.items.map((x) => x.title), [`${tag} expiring`]);
    assert.equal(list.data.counts.expired >= 1, true);
    // Edit without touching the expiry works; publishing it again needs a new, future expiry.
    assert.equal((await call(`/admin/announcements/${soon.data.id}`, { token: superToken, method: "PATCH", body: { title: `${tag} expiring v2` } })).status, 200);
    await call(`/admin/announcements/${soon.data.id}/unpublish`, { token: superToken, method: "POST" });
    assert.equal((await call(`/admin/announcements/${soon.data.id}/publish`, { token: superToken, method: "POST" })).status, 422);
    const extended = await call(`/admin/announcements/${soon.data.id}`, { token: superToken, method: "PATCH", body: { expiresAt: new Date(Date.now() + 7200_000).toISOString() } });
    assert.equal(extended.status, 200);
    assert.equal((await call(`/admin/announcements/${soon.data.id}/publish`, { token: superToken, method: "POST" })).data.state, "live");
  });

  await t.test("unpublish hides it, a second unpublish is refused, it can be republished", async () => {
    const r = await call(`/admin/announcements/${a.id}/unpublish`, { token: superToken, method: "POST" });
    assert.equal(r.data.state, "unpublished");
    assert.ok(!(await feed(sara)).some((x) => x.id === a.id));
    assert.equal((await call(`/admin/announcements/${a.id}/unpublish`, { token: superToken, method: "POST" })).data.code, "INVALID_TRANSITION");
    assert.equal((await call(`/admin/announcements/${a.id}/publish`, { token: superToken, method: "POST" })).data.state, "live");
  });

  await t.test("list filters and counts", async () => {
    const q = (s) => call(`/admin/announcements?q=${tag}&${s}`, { token: superToken });
    const all = await q("pageSize=100");
    assert.ok(all.data.total >= 6);
    assert.equal((await q("category=academic&pageSize=100")).data.total, all.data.total, "all made academic");
    assert.equal((await q("category=event")).data.total, 0);
    assert.equal((await q("priority=urgent")).data.items.every((x) => x.priority === "urgent"), true);
    const paged = await q("pageSize=2&page=2");
    assert.equal(paged.data.items.length, 2);
    const sum = Object.values(all.data.counts).reduce((x, y) => x + y, 0);
    assert.equal(sum, all.data.total);
    assert.equal((await call("/admin/announcements?q=%25", { token: superToken })).data.total, 0, "% is not a wildcard");
  });

  await t.test("delete removes it everywhere; every change is in the audit log", async () => {
    assert.equal((await call(`/admin/announcements/${a.id}`, { token: nobody, method: "DELETE" })).status, 403);
    assert.equal((await call(`/admin/announcements/${a.id}`, { token: viewer, method: "DELETE" })).status, 403);
    assert.equal((await call(`/admin/announcements/${a.id}`, { token: manager, method: "DELETE" })).status, 204);
    assert.equal((await call(`/admin/announcements/${a.id}`, { token: manager, method: "DELETE" })).status, 404);
    assert.ok(!(await feed(sara)).some((x) => x.id === a.id));
    const log = await call(`/admin/changelog?category=announcements&q=${tag}&pageSize=100`, { token: superToken });
    const actions = new Set(log.data.items.map((e) => e.action));
    for (const action of ["announcement_created", "announcement_updated", "announcement_published", "announcement_unpublished", "announcement_deleted"]) {
      assert.ok(actions.has(action), `${action} is logged`);
    }
    const updated = log.data.items.find((e) => e.action === "announcement_updated" && e.changes?.some((c) => c.field === "priority"));
    assert.deepEqual(updated.changes.find((c) => c.field === "priority"), { field: "priority", label: "Priority", from: "normal", to: "urgent" });
  });

  // tanawar_app may delete announcements: leave the database as it was found. One hook, so it runs before the pool closes.
  after(async () => {
    await pool.query("delete from announcements where title like $1", [`${tag}%`]).catch(() => {});
    await h.close();
  });
});
