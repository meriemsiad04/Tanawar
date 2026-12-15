/**
 * Student verification end to end: sign up, admin directory and document, reject / resubmit / approve, e-mail.
 * Needs a throwaway database with the migrations and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("admin API: student verification", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  const uploads = await mkdtemp(path.join(tmpdir(), "tanawar-uploads-"));
  process.env.DATABASE_URL = url;
  process.env.UPLOAD_DIR = uploads;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { mailer } = await import("../src/mail.js");
  const inbox = [];
  t.mock.method(mailer, "send", async (message) => inbox.push(message));
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  after(async () => {
    server.close();
    await pool.end();
    await rm(uploads, { recursive: true, force: true });
  });

  const call = async (route, { token, body, method = body ? "POST" : "GET" } = {}) => {
    const form = body instanceof FormData;
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && !form && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && (form ? body : JSON.stringify(body)),
    });
    const json = res.headers.get("content-type")?.includes("json");
    return { status: res.status, headers: res.headers, data: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };

  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const form = (fields) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.append(name, value);
    body.append("document", new Blob([PNG], { type: "image/png" }), "card.png");
    return body;
  };

  const admin = (await call("/auth/login", { body: { matricule: "100000000001", password: "admin1234" } })).data.token;
  const matricule = String(Date.now()).slice(-12);
  const identity = { fullName: "Test Student", matricule, documentType: "student_card" };
  const signUp = await call("/auth/register", {
    body: form({ ...identity, method: "email", email: `t${matricule}@example.com`, password: "secret123" }),
  });
  assert.equal(signUp.status, 201);
  const student = signUp.data.token;

  const find = async (tab) => (await call(`/admin/students?verification=${tab}&q=${matricule}`, { token: admin })).data;
  const detail = async () => {
    const { items } = (await call(`/admin/students?q=${matricule}`, { token: admin })).data;
    return (await call(`/admin/students/${items[0].id}`, { token: admin })).data;
  };

  await t.test("admins only", async () => {
    for (const route of ["/admin/students", "/admin/registrations/1/document"]) {
      assert.equal((await call(route)).status, 401);
      assert.equal((await call(route, { token: student })).status, 403);
    }
    assert.equal((await call("/admin/registrations/1/approve", { token: student, method: "POST" })).status, 403);
  });

  await t.test("a new student waits in the 'pending' tab, with a document the admin can open", async () => {
    const list = await find("pending");
    assert.equal(list.total, 1);
    assert.ok(list.counts.pending >= 1 && list.counts.approved >= 1);
    const s = await detail();
    assert.equal(s.verification.attempts, 1);
    const doc = await call(`/admin/registrations/${s.registrationId}/document`, { token: admin });
    assert.equal(doc.status, 200);
    assert.equal(doc.headers.get("content-type"), "image/png");
    assert.deepEqual(doc.data, PNG);
  });

  await t.test("search text is literal and unknown filters are refused", async () => {
    assert.equal((await call("/admin/students?q=%25%25%25", { token: admin })).data.total, 0);
    assert.equal((await call("/admin/students?verification=nope", { token: admin })).status, 400);
    assert.equal((await call("/admin/students/not-an-id", { token: admin })).status, 404);
    assert.equal((await call("/admin/registrations/999999999/approve", { token: admin, method: "POST" })).status, 404);
  });

  await t.test("reject: the student gets the reason by e-mail", async () => {
    const { registrationId } = await detail();
    const reject = (body) => call(`/admin/registrations/${registrationId}/reject`, { token: admin, body });
    assert.equal((await reject({ reason: "short" })).status, 422);
    inbox.length = 0;
    const reason = "The back of your student card is missing.";
    const res = await reject({ reason });
    assert.equal(res.status, 200);
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].to, `t${matricule}@example.com`);
    assert.ok(inbox[0].text.includes(reason) && inbox[0].text.includes("rejected"));
    assert.equal((await find("rejected")).total, 1);
    assert.equal((await reject({ reason })).data.code, "ALREADY_REVIEWED");
    assert.equal(inbox.length, 1); // no second e-mail
  });

  await t.test("resubmit, reject again, then approval", async () => {
    const mine = await call("/students/me/verification", { token: student });
    assert.equal(mine.data.status, "rejected");
    assert.equal((await call("/students/me/verification", { token: student, body: form(identity) })).data.status, "pending");
    assert.equal((await call("/students/me/verification", { token: student, body: form(identity) })).data.code, "NOT_REJECTED");

    let s = await detail();
    await call(`/admin/registrations/${s.registrationId}/reject`, { token: admin, body: { reason: "This is not a UMBB document." } });
    assert.equal((await find("rejected")).total, 1);

    await call("/students/me/verification", { token: student, body: form(identity) });
    s = await detail();
    const approved = await call(`/admin/registrations/${s.registrationId}/approve`, { token: admin, method: "POST" });
    assert.equal(approved.data.status, "approved");
    assert.equal((await find("approved")).total, 1);
    s = await detail();
    assert.equal(s.submissions.length, 3);
    assert.equal(s.moderation.length, 3);
    assert.equal((await call("/auth/me", { token: student })).data.verificationStatus, "approved");
  });
});
