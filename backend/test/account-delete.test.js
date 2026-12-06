/**
 * Deleting and blocking accounts: a deleted student can register again, a banned one can't.
 * Needs a throwaway database with the migrations and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("account deletion and blocking", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  const uploads = await mkdtemp(path.join(tmpdir(), "tanawar-uploads-"));
  process.env.DATABASE_URL = url;
  process.env.UPLOAD_DIR = uploads;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { mailer } = await import("../src/mail.js");
  t.mock.method(mailer, "send", async () => {});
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
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };

  const matricule = String(Date.now() + 1).slice(-12);
  const email = `d${matricule}@example.com`;
  const register = () => {
    const body = new FormData();
    const fields = { method: "email", email, password: "secret123", fullName: "Delete Me", matricule, documentType: "student_card" };
    for (const [name, value] of Object.entries(fields)) body.append(name, value);
    body.append("document", new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])], { type: "image/png" }), "card.png");
    return call("/auth/register", { body });
  };
  const admin = (await call("/auth/login", { body: { matricule: "100000000001", password: "admin1234" } })).data.token;
  const studentId = async () => (await call(`/admin/students?q=${matricule}`, { token: admin })).data.items[0].id;
  const deleteSelf = (token, currentPassword) =>
    call("/students/me", { token, method: "DELETE", body: { currentPassword, confirm: "DELETE" } });

  await t.test("an admin adds a student, who can sign in with the one-time password", async () => {
    const added = { fullName: "Added Byadmin", matricule: String(Date.now() + 2).slice(-12), email: `a${Date.now()}@example.com` };
    const created = await call("/admin/students", { token: admin, body: added });
    assert.equal(created.status, 201);
    const login = await call("/auth/login", { body: { matricule: added.matricule, password: created.data.password } });
    assert.equal(login.data.user.verificationStatus, "approved");
    assert.equal((await call("/admin/students", { token: admin, body: added })).data.code, "MATRICULE_TAKEN");
    assert.equal((await call("/admin/students", { token: login.data.token, body: added })).status, 403);
  });

  await t.test("a student who deletes their account can register again", async () => {
    const { token } = (await register()).data;
    assert.equal((await deleteSelf(token, "wrong")).data.code, "WRONG_PASSWORD");
    assert.equal((await deleteSelf(token, "secret123")).status, 204);
    assert.equal((await call("/auth/me", { token })).status, 401);
    assert.equal((await register()).status, 201);
  });

  await t.test("a student deleted by an admin can register again", async () => {
    const id = await studentId();
    assert.equal((await call(`/admin/students/${id}`, { token: admin, method: "DELETE" })).status, 204);
    assert.equal((await register()).status, 201);
  });

  await t.test("a banned student can't be deleted or register again", async () => {
    const id = await studentId();
    const ban = await call(`/admin/students/${id}/ban`, { token: admin, body: { reason: "Repeated abuse of the rules" } });
    assert.equal(ban.status, 204);
    const refused = await call(`/admin/students/${id}`, { token: admin, method: "DELETE" });
    assert.equal(refused.data.code, "ACCOUNT_BLOCKED");
    assert.equal((await register()).data.code, "MATRICULE_TAKEN");
    const again = await call("/admin/students", { token: admin, body: { fullName: "Delete Me", matricule, email } });
    assert.equal(again.data.code, "MATRICULE_TAKEN");
    const login = await call("/auth/login", { body: { matricule, password: "secret123" } });
    assert.equal(login.data.code, "ACCOUNT_BANNED");
  });

  await t.test("lifting the ban restores access and is recorded", async () => {
    const id = await studentId();
    assert.equal((await call(`/admin/students/${id}/reinstate`, { token: admin, body: {} })).status, 204);
    assert.equal((await call("/auth/login", { body: { matricule, password: "secret123" } })).status, 200);
    const { data } = await call(`/admin/students/${id}`, { token: admin });
    assert.deepEqual(data.moderation.map((m) => m.action), ["unbanned", "banned"]);
  });
});
