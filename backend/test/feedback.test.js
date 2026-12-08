/**
 * Feedback: students send feedback / suggestions / bug reports; operators read, filter, reply and change the status.
 * Needs a throwaway database with migrations 001-006 and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { start } from "./helpers.js";

const url = process.env.TEST_DATABASE_URL;

test("feedback", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  const h = await start(t);
  after(h.close);
  const { call, superToken } = h;

  const ann = await h.student();
  const bob = await h.student();
  const pending = await h.login("202131012348", "demo1234");
  const reader = await h.operator(["feedback.view"]);
  const responder = await h.operator(["feedback.respond"]); // requires feedback.view
  const nobody = await h.operator(["announcements.manage"]);
  const tag = `T${h.run}`;
  const send = (token, over = {}) =>
    call("/feedback", { token, body: { type: "suggestion", subject: `${tag} Dark mode`, message: "Please add a darker theme for the classroom.", ...over } });

  await t.test("authentication and permissions", async () => {
    assert.equal((await call("/feedback", { body: {} })).status, 401);
    assert.equal((await call("/feedback/mine")).status, 401);
    assert.equal((await send(superToken)).status, 403, "operators don't send feedback");
    assert.equal((await send(pending)).data.code, "VERIFICATION_PENDING");
    assert.equal((await call("/admin/feedback")).status, 401);
    assert.equal((await call("/admin/feedback", { token: ann.token })).status, 403);
    assert.equal((await call("/admin/feedback", { token: nobody })).status, 403);
    assert.equal((await call("/admin/feedback", { token: reader })).status, 200);
  });

  await t.test("validation", async () => {
    for (const over of [{ type: "praise" }, { type: undefined }, { subject: "ab" }, { subject: "x".repeat(121) }, { message: "too short" }, { message: "x".repeat(2001) }]) {
      const r = await send(ann.token, over);
      assert.equal(r.status, 422, JSON.stringify(over).slice(0, 60));
      assert.ok(Object.keys(r.data.fields).length);
    }
  });

  let first;
  await t.test("a student submits each kind and sees them in their own list", async () => {
    first = await send(ann.token);
    assert.equal(first.status, 201);
    assert.equal(first.data.status, "new");
    const bug = await send(ann.token, { type: "bug", subject: `${tag} Timer freezes`, message: "The study timer freezes after I switch tabs." });
    const general = await send(ann.token, { type: "feedback", subject: `${tag} Great app`, message: "I use it every day, thank you for building it." });
    assert.equal(bug.status, 201);
    assert.equal(general.status, 201);
    await send(bob.token, { subject: `${tag} Bob idea`, message: "Let me filter sessions by lecturer, please." });
    const mine = await call("/feedback/mine", { token: ann.token });
    assert.equal(mine.data.length, 3);
    assert.ok(mine.data.every((f) => f.responses.length === 0 && !("author" in f)));
    assert.equal((await call("/feedback/mine", { token: bob.token })).data.length, 1, "students only see their own");
  });

  await t.test("operators list, filter and search", async () => {
    const q = (s) => call(`/admin/feedback?q=${tag}&${s}`, { token: reader });
    const all = await q("pageSize=100");
    assert.equal(all.data.total, 4);
    assert.deepEqual(all.data.counts, { new: 4, in_progress: 0, resolved: 0, closed: 0 });
    assert.equal(all.data.items[0].author.name, "Test Student");
    assert.ok(all.data.items[0].author.matricule);
    assert.equal((await q("type=bug")).data.total, 1);
    assert.equal((await q("type=suggestion")).data.total, 2);
    assert.equal((await q("status=resolved")).data.total, 0);
    assert.equal((await q("period=1")).data.total, 4);
    assert.equal((await q("pageSize=2&page=2")).data.items.length, 2);
    assert.equal((await call(`/admin/feedback?q=${ann.matricule}`, { token: reader })).data.total, 3, "search by matricule");
    assert.equal((await call("/admin/feedback?q=%25", { token: reader })).data.total, 0, "% is not a wildcard");
    assert.equal((await q("type=nope")).status, 400);
    assert.equal((await q("status=nope")).status, 400);
    // Counts ignore the status filter so the tabs keep their totals.
    assert.equal((await q("status=closed")).data.counts.new, 4);
  });

  await t.test("reading is not responding", async () => {
    const detail = await call(`/admin/feedback/${first.data.id}`, { token: reader });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.message, first.data.message);
    assert.deepEqual(detail.data.responses, []);
    assert.equal((await call(`/admin/feedback/${first.data.id}/responses`, { token: reader, body: { message: "hi" } })).status, 403);
    assert.equal((await call(`/admin/feedback/${first.data.id}`, { token: reader, method: "PATCH", body: { status: "closed" } })).status, 403);
    assert.equal((await call("/admin/feedback/not-a-uuid", { token: reader })).status, 404);
    assert.equal((await call("/admin/feedback/00000000-0000-4000-8000-000000000000", { token: reader })).status, 404);
  });

  await t.test("a reply reaches the student without the operator's name and moves the submission along", async () => {
    const reply = (body) => call(`/admin/feedback/${first.data.id}/responses`, { token: responder, body });
    assert.equal((await reply({ message: "  " })).status, 422);
    assert.equal((await reply({ message: "ok", status: "nope" })).status, 422);
    const r = await reply({ message: "Thanks, a dark theme is planned for next term." });
    assert.equal(r.status, 201);
    assert.equal(r.data.status, "in_progress", "a new submission becomes in progress");
    assert.equal(r.data.responses.length, 1);
    assert.equal(r.data.responses[0].authorName, "Test Operator");
    const mine = (await call("/feedback/mine", { token: ann.token })).data.find((f) => f.id === first.data.id);
    assert.equal(mine.status, "in_progress");
    assert.deepEqual(mine.responses.map((x) => Object.keys(x).sort()), [["createdAt", "message"]]);
    assert.equal(mine.responses[0].message, "Thanks, a dark theme is planned for next term.");
    const done = await reply({ message: "Shipped in v2.", status: "resolved" });
    assert.equal(done.data.status, "resolved");
    assert.equal(done.data.responses.length, 2);
  });

  await t.test("status changes", async () => {
    const patch = (body) => call(`/admin/feedback/${first.data.id}`, { token: responder, method: "PATCH", body });
    assert.equal((await patch({ status: "bogus" })).status, 422);
    assert.equal((await patch({ status: "closed" })).data.status, "closed");
    assert.equal((await patch({ status: "closed" })).status, 200, "no-op is fine");
    const counts = (await call(`/admin/feedback?q=${tag}`, { token: reader })).data.counts;
    assert.deepEqual(counts, { new: 3, in_progress: 0, resolved: 0, closed: 1 });
  });

  await t.test("a student can send 5 a day, then is told to wait", async () => {
    const carl = await h.student();
    for (let i = 0; i < 5; i++) assert.equal((await send(carl.token, { subject: `${tag} spam ${i}` })).status, 201);
    const sixth = await send(carl.token, { subject: `${tag} spam 6` });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.data.code, "RATE_LIMITED");
    assert.equal((await send(bob.token, { subject: `${tag} bob again` })).status, 201, "the limit is per student");
  });

  await t.test("the audit log records replies and status changes", async () => {
    const log = await call(`/admin/changelog?category=feedback&q=${tag}&pageSize=100`, { token: superToken });
    const actions = log.data.items.map((e) => e.action);
    assert.ok(actions.includes("feedback_responded") && actions.includes("feedback_status_changed"));
    const change = log.data.items.find((e) => e.action === "feedback_status_changed");
    assert.deepEqual(change.changes, [{ field: "status", label: "Status", from: "resolved", to: "closed" }]);
  });

  await t.test("replies can't be edited or deleted by the application's database role", async () => {
    await assert.rejects(h.pool.query("delete from feedback_responses"), /permission denied/);
    await assert.rejects(h.pool.query("update feedback_responses set message = 'x'"), /permission denied/);
  });
});
