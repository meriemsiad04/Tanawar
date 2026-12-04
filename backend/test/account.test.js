/**
 * End-to-end tests for account & security (password, email, devices, export, deactivate, delete).
 * Same setup as sessions.test.js: a database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 * Every test uses throwaway students created here (password "demo1234"). Afterwards they are anonymized
 * with delete_account() (the API role can't erase rows from users), so each run leaves "Deleted user" rows.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;
// bcrypt hash of "demo1234" (the one seed.sql uses).
const DEMO_HASH = "$2a$10$FzT62LjPryLw/ACppYqnS.GVRI7kk7eOUEt5KKpzehS2NwE9gHorS";

test("account API", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  after(async () => {
    server.close();
    // The API role can't erase users (by design): anonymize the throwaway ones like a real deletion does.
    await pool.query("select delete_account(id) from users where id = any($1::bigint[]) and deleted_at is null", [created]);
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    const isJson = res.headers.get("content-type")?.includes("json");
    return { status: res.status, headers: res.headers, data: res.status === 204 || !isJson ? null : await res.json() };
  };
  const login = async (matricule, password = "demo1234") =>
    (await call("/auth/login", { method: "POST", body: { matricule, password } })).data?.token;

  /** A new approved student with a profile. Returns { id, matricule, email }. */
  let n = 0;
  const newStudent = async () => {
    const matricule = `2099${String(Date.now()).slice(-6)}${String(n++).padStart(2, "0")}`;
    const email = `account-test-${matricule}@tanawar.dev`;
    const { rows } = await pool.query(
      `insert into users (email, full_name, matricule, password_hash, verification_status, email_verified_at)
       values ($1, 'Test Student', $2, $3, 'approved', now()) returning id`,
      [email, matricule, DEMO_HASH],
    );
    const id = rows[0].id;
    created.push(id);
    await pool.query("insert into user_settings (user_id) values ($1)", [id]);
    await pool.query(
      `insert into user_profiles (user_id, department_id, level) select $1, id, 'L3' from departments where name = 'Informatique'`,
      [id],
    );
    return { id, matricule, email };
  };

  await t.test("change password: other devices are signed out, this one stays", async () => {
    const s = await newStudent();
    const phone = await login(s.matricule);
    const laptop = await login(s.matricule);

    const wrong = await call("/auth/me/password", { method: "PUT", token: laptop, body: { currentPassword: "nope1234", newPassword: "better123" } });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.data.code, "WRONG_PASSWORD");

    const weak = await call("/auth/me/password", { method: "PUT", token: laptop, body: { currentPassword: "demo1234", newPassword: "short" } });
    assert.equal(weak.status, 422);
    assert.ok(weak.data.fields.newPassword);

    const same = await call("/auth/me/password", { method: "PUT", token: laptop, body: { currentPassword: "demo1234", newPassword: "demo1234" } });
    assert.equal(same.status, 422);

    const ok = await call("/auth/me/password", { method: "PUT", token: laptop, body: { currentPassword: "demo1234", newPassword: "better123" } });
    assert.equal(ok.status, 204);
    assert.equal((await call("/auth/me", { token: laptop })).status, 200);
    assert.equal((await call("/auth/me", { token: phone })).status, 401);
    assert.equal(await login(s.matricule), undefined);
    assert.ok(await login(s.matricule, "better123"));
  });
});
