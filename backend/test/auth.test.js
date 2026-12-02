/**
 * End-to-end auth tests against a real database that has the migrations and seed.sql applied.
 * They create accounts, so use a throwaway database:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("auth API", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  const uploads = await mkdtemp(path.join(tmpdir(), "tanawar-uploads-"));
  process.env.DATABASE_URL = url;
  process.env.UPLOAD_DIR = uploads;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { mailer } = await import("../src/mail.js");
  const inbox = [];
  t.mock.method(mailer, "send", async (message) => inbox.push(message));
  const tokenIn = (message) => message.text.match(/#token=([\w-]+)/)[1];
  let server;
  let base;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  base = `http://localhost:${server.address().port}/api`;
  after(async () => {
    server.close();
    await pool.end();
    await rm(uploads, { recursive: true, force: true });
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const isForm = body instanceof FormData;
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && !isForm && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && (isForm ? body : JSON.stringify(body)),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const login = (matricule, password) => call("/auth/login", { method: "POST", body: { matricule, password } });

  const matricule = String(Date.now()).slice(-12);
  const email = `test${matricule}@tanawar.dev`;
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const form = (overrides = {}, file = png) => {
    const body = new FormData();
    const values = { method: "email", email, password: "secret123", fullName: "Test Student", matricule, documentType: "student_card", ...overrides };
    for (const [key, value] of Object.entries(values)) body.append(key, value);
    body.append("document", new Blob([file]), "card.png");
    return body;
  };
  const storedFiles = async () => (await readdir(path.join(uploads, "verification")).catch(() => [])).length;

  await t.test("seeded student signs in and /me matches", async () => {
    const { status, data } = await login("202131012345", "demo1234");
    assert.equal(status, 200);
    assert.equal(data.user.verificationStatus, "approved");
    assert.equal(data.user.profileCompleted, true);
    assert.equal(data.user.field, "Informatique");
    assert.equal("password_hash" in data.user, false);
    const me = await call("/auth/me", { token: data.token });
    assert.deepEqual(me.data, data.user);
  });

  await t.test("wrong password and unknown matricule look the same", async () => {
    const a = await login("202131012345", "nope");
    const b = await login("999999999999", "nope");
    assert.equal(a.status, 401);
    assert.deepEqual(a.data, b.data);
  });

  await t.test("invalid input and fake files are refused, nothing is stored", async () => {
    const invalid = await call("/auth/register", { method: "POST", body: form({ password: "short", matricule: "abc" }) });
    assert.equal(invalid.status, 422);
    assert.deepEqual(Object.keys(invalid.data.fields).sort(), ["matricule", "password"]);
    const fake = await call("/auth/register", { method: "POST", body: form({}, Buffer.from("<svg onload=alert(1)>")) });
    assert.equal(fake.status, 415);
    const big = await call("/auth/register", { method: "POST", body: form({}, Buffer.alloc(5 * 1024 * 1024 + 1)) });
    assert.equal(big.status, 413);
    assert.equal(await storedFiles(), 0);
  });

  await t.test("register creates a pending account; duplicates are refused", async () => {
    const created = await call("/auth/register", { method: "POST", body: form() });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.user.verificationStatus, "pending");
    assert.equal(created.data.user.role, "student");
    const again = await call("/auth/register", { method: "POST", body: form() });
    assert.equal(again.status, 409);
    assert.equal(again.data.code, "MATRICULE_TAKEN");
    const sameEmail = await call("/auth/register", { method: "POST", body: form({ matricule: `9${matricule.slice(1)}` }) });
    assert.equal(sameEmail.data.code, "EMAIL_TAKEN");
    assert.equal(await storedFiles(), 1);
    assert.equal((await login(matricule, "secret123")).status, 200);
  });

  await t.test("the password is stored hashed and nobody can choose their role", async () => {
    const other = `8${matricule.slice(1)}`;
    const body = form({ matricule: other, email: `x${email}`, role: "admin", verification_status: "approved" });
    const { data } = await call("/auth/register", { method: "POST", body });
    assert.equal(data.user.role, "student");
    assert.equal(data.user.verificationStatus, "pending");
    const { rows } = await pool.query("select password_hash from users where matricule = $1", [other]);
    assert.match(rows[0].password_hash, /^\$2[aby]\$12\$/);
  });

  await t.test("email verification: one working link at a time, used once", async () => {
    const { token } = (await login(matricule, "secret123")).data;
    const first = inbox.find((m) => m.to === email);
    assert.ok(first, "registration sends a link");
    assert.equal((await call("/auth/me", { token })).data.emailVerified, false);

    assert.equal((await call("/auth/resend-verification", { method: "POST", token })).status, 204);
    const second = inbox.at(-1);
    const verify = (message) => call("/auth/verify-email", { method: "POST", body: { token: tokenIn(message) } });
    assert.equal((await verify(first)).data.code, "INVALID_OR_EXPIRED_TOKEN");
    assert.equal((await verify(second)).status, 204);
    assert.equal((await verify(second)).status, 400);
    assert.equal((await call("/auth/me", { token })).data.emailVerified, true);
    assert.equal((await call("/auth/resend-verification", { method: "POST", token })).data.code, "ALREADY_VERIFIED");
  });

  await t.test("logout revokes only that token; logout-all revokes every one", async () => {
    const one = (await login(matricule, "secret123")).data.token;
    const two = (await login(matricule, "secret123")).data.token;
    assert.equal((await call("/auth/logout", { method: "POST", token: one })).status, 204);
    assert.equal((await call("/auth/me", { token: one })).status, 401);
    assert.equal((await call("/auth/me", { token: two })).status, 200);
    await call("/auth/logout-all", { method: "POST", token: two });
    assert.equal((await call("/auth/me", { token: two })).status, 401);
  });

  await t.test("a banned account loses access immediately", async () => {
    const { token } = (await login(matricule, "secret123")).data;
    await pool.query("update users set status = 'banned' where matricule = $1", [matricule]);
    const me = await call("/auth/me", { token });
    assert.equal(me.status, 403);
    assert.equal(me.data.code, "ACCOUNT_BANNED");
    assert.equal((await login(matricule, "secret123")).data.code, "ACCOUNT_BANNED");
  });

  await t.test("no token, bad JSON and unknown routes", async () => {
    assert.equal((await call("/auth/me")).status, 401);
    assert.equal((await call("/auth/me", { token: "garbage" })).status, 401);
    assert.equal((await call("/nothing")).status, 404);
    const bad = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
    assert.equal(bad.status, 400);
  });

  await t.test("repeated failures on one matricule are rate limited", async () => {
    let status;
    for (let i = 0; i < 11; i++) ({ status } = await login("202131012346", "wrong"));
    assert.equal(status, 429);
  });
});
