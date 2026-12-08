/**
 * Forgot password end to end: POST /auth/forgot-password e-mails a one-time link, POST /auth/reset-password uses it.
 * Needs a throwaway database with the migrations and seed.sql applied:  TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("auth API: forgot password", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { mailer } = await import("../src/mail.js");
  const inbox = [];
  t.mock.method(mailer, "send", async (message) => inbox.push(message));
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;

  const call = async (route, { token, body, method = body ? "POST" : "GET" } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: res.status === 204 ? null : await res.json().catch(() => null) };
  };
  const login = async (password) => call("/auth/login", { body: { matricule: YACINE, password } });
  const YACINE = "202131012346";
  const lastLink = () => /#token=([\w-]+)/.exec(inbox.at(-1).text)[1];
  const ask = (identifier) => call("/auth/forgot-password", { body: { identifier } });

  after(async () => {
    // Back to the seed password, whatever happened above.
    const bcrypt = (await import("bcryptjs")).default;
    await pool.query("update users set password_hash = $2 where matricule = $1", [YACINE, await bcrypt.hash("demo1234", 4)]);
    server.close();
    await pool.end();
  });

  await t.test("asking never tells whether the account exists", async () => {
    assert.equal((await ask("")).status, 422);
    assert.equal((await ask("not an id")).status, 422);
    const before = inbox.length;
    assert.equal((await ask("209999999999")).status, 204);
    assert.equal((await ask("nobody@example.com")).status, 204);
    assert.equal(inbox.length, before, "no e-mail for an unknown account");
  });

  await t.test("the link resets the password once and signs every device out", async () => {
    const oldSession = (await login("demo1234")).data.token;
    assert.ok(oldSession);
    assert.equal((await ask(YACINE)).status, 204);
    await new Promise((r) => setTimeout(r, 50)); // the mail is sent after the answer
    assert.match(inbox.at(-1).subject, /reset/i);
    const token = lastLink();

    const weak = await call("/auth/reset-password", { body: { token, password: "short" } });
    assert.equal(weak.status, 422);
    assert.ok(weak.data.fields.password);
    assert.equal((await call("/auth/reset-password", { body: { token: "nope", password: "newpass123" } })).data.code, "INVALID_TOKEN");

    assert.equal((await call("/auth/reset-password", { body: { token, password: "newpass123" } })).status, 204);
    assert.equal((await call("/auth/me", { token: oldSession })).status, 401, "old devices are signed out");
    assert.equal((await login("demo1234")).status, 401);
    assert.equal((await login("newpass123")).status, 200);
    assert.equal((await call("/auth/reset-password", { body: { token, password: "another123" } })).data.code, "INVALID_TOKEN", "works once");
  });

  await t.test("a new link cancels the previous one; the e-mail works as identifier", async () => {
    const { email } = (await pool.query("select email from users where matricule = $1", [YACINE])).rows[0];
    await ask(YACINE);
    await new Promise((r) => setTimeout(r, 50));
    const first = lastLink();
    await ask(email.toUpperCase());
    await new Promise((r) => setTimeout(r, 50));
    const second = lastLink();
    assert.notEqual(first, second);
    assert.equal((await call("/auth/reset-password", { body: { token: first, password: "demo1234" } })).data.code, "INVALID_TOKEN");
    assert.equal((await call("/auth/reset-password", { body: { token: second, password: "demo1234" } })).status, 204);
  });
});
