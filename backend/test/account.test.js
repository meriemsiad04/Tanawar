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
  const { mailer } = await import("../src/mail.js");
  const mails = []; // e-mails are caught here instead of being sent or printed
  mailer.send = async (mail) => void mails.push(mail);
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

  await t.test("change email: nothing changes until the link sent to the new address is opened", async () => {
    const s = await newStudent();
    const other = await newStudent();
    const token = await login(s.matricule);
    const change = (body) => call("/auth/me/email", { method: "PUT", token, body });
    const newEmail = `new-${s.matricule}@tanawar.dev`;

    assert.equal((await change({ email: newEmail, currentPassword: "wrong123" })).data.code, "WRONG_PASSWORD");
    assert.ok((await change({ email: "not-an-email", currentPassword: "demo1234" })).data.fields.email);
    assert.ok((await change({ email: s.email, currentPassword: "demo1234" })).data.fields.email);
    assert.equal((await change({ email: other.email, currentPassword: "demo1234" })).data.code, "EMAIL_TAKEN");

    mails.length = 0;
    const ok = await change({ email: ` ${newEmail.toUpperCase()} `, currentPassword: "demo1234" });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.email, s.email);
    assert.equal(ok.data.pendingEmail, newEmail);
    assert.deepEqual(mails.map((m) => m.to).sort(), [newEmail, s.email].sort());
    assert.equal((await call("/auth/me", { token })).data.email, s.email);

    const link = mails.find((m) => m.to === newEmail).text.match(/#token=(\S+)/)[1];
    assert.equal((await call("/auth/verify-email", { method: "POST", body: { token: link } })).status, 204);
    assert.equal((await call("/auth/me", { token })).data.email, newEmail);
    assert.equal((await call("/auth/verify-email", { method: "POST", body: { token: link } })).status, 400); // used once
  });

  await t.test("devices: list them, sign one out, never someone else's", async () => {
    const s = await newStudent();
    const other = await newStudent();
    const laptop = await login(s.matricule);
    const phone = await login(s.matricule);

    const list = (await call("/auth/sessions", { token: laptop })).data;
    assert.equal(list.length, 2);
    assert.equal(list[0].current, true);
    assert.equal(list[1].current, false);
    assert.deepEqual(Object.keys(list[0]).sort(), ["browser", "createdAt", "current", "device", "id", "lastActiveAt", "location", "os"]);

    const otherToken = await login(other.matricule);
    assert.equal((await call(`/auth/sessions/${list[1].id}`, { method: "DELETE", token: otherToken })).status, 404);
    assert.equal((await call("/auth/me", { token: phone })).status, 200);

    assert.equal((await call(`/auth/sessions/${list[1].id}`, { method: "DELETE", token: laptop })).status, 204);
    assert.equal((await call("/auth/me", { token: phone })).status, 401);
    assert.equal((await call("/auth/sessions", { token: laptop })).data.length, 1);
    assert.equal((await call("/auth/sessions/abc", { method: "DELETE", token: laptop })).status, 404);
  });

  await t.test("export: a JSON file with my data and no secrets", async () => {
    const s = await newStudent();
    const token = await login(s.matricule);
    const res = await fetch(`${base}/students/me/export`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-disposition"), /attachment; filename="?tanawar-data-\d{4}-\d{2}-\d{2}\.json"?/);
    const raw = await res.text();
    const data = JSON.parse(raw);
    assert.equal(data.account.matricule, s.matricule);
    assert.equal(data.profile.major, "Informatique");
    assert.equal(data.devices.length, 1);
    assert.ok(Array.isArray(data.sessions.hosted) && Array.isArray(data.connections));
    for (const secret of ["password_hash", "token_hash", "storage_key", "avatar_key", "$2a$"]) assert.ok(!raw.includes(secret), secret);

    const admin = await login("100000000001", "admin1234");
    assert.equal((await call("/students/me/export", { token: admin })).data.code, "STUDENTS_ONLY");
  });

  await t.test("deactivate: hidden and signed out until the next sign-in", async () => {
    const s = await newStudent();
    const token = await login(s.matricule);
    const other = await login(s.matricule);
    const deactivate = (body) => call("/students/me/deactivate", { method: "POST", token, body });

    assert.ok((await deactivate({ currentPassword: "demo1234" })).data.fields.confirm);
    assert.equal((await deactivate({ currentPassword: "wrong123", confirm: true })).data.code, "WRONG_PASSWORD");
    assert.equal((await deactivate({ currentPassword: "demo1234", confirm: true })).status, 204);

    assert.equal((await call("/auth/me", { token })).status, 401);
    assert.equal((await call("/auth/me", { token: other })).status, 401);
    const status = async () => (await pool.query("select status from users where id = $1", [s.id])).rows[0].status;
    assert.equal(await status(), "deactivated");
    assert.ok(await login(s.matricule)); // signing in again reactivates
    assert.equal(await status(), "active");
  });

  await t.test("delete: permanent, upcoming sessions cancelled, files removed", async () => {
    const { mkdir, writeFile, access } = await import("node:fs/promises");
    const path = await import("node:path");
    const { config } = await import("../src/config.js");
    const s = await newStudent();
    const token = await login(s.matricule);
    const remove = (body) => call("/students/me", { method: "DELETE", token, body });

    // A verification document on disk, and an upcoming session the student hosts.
    const key = `verification/account-test-${s.matricule}.pdf`;
    await mkdir(path.join(config.uploadDir, "verification"), { recursive: true });
    await writeFile(path.join(config.uploadDir, key), "%PDF-1.4 test");
    await pool.query(
      `insert into verification_submissions (user_id, full_name, matricule, document_type, storage_key, original_name, mime_type, size_bytes, sha256, status, reviewed_at)
       values ($1, 'Test Student', $2, 'student_card', $3, 'card.pdf', 'application/pdf', 13, repeat('a', 64), 'approved', now())`,
      [s.id, s.matricule, key],
    );
    const session = await call("/sessions", {
      method: "POST",
      token,
      body: {
        type: "scheduled", title: "Deleted host session", description: "Should be cancelled.", module: "Bases de données",
        level: "L3", seats: 5, duration: 60, startsAt: new Date(Date.now() + 40 * 24 * 3600_000).toISOString(),
        mode: "online", meetingLink: "https://meet.google.com/abc-defg-hij", visibility: "public",
      },
    });
    assert.equal(session.status, 201);

    // The route is src/students/account.js from `integration`: this test passes once integration is merged in.
    assert.equal((await remove({ currentPassword: "demo1234", confirm: "delete" })).status, 422);
    assert.equal((await remove({ currentPassword: "wrong123", confirm: "DELETE" })).data.code, "WRONG_PASSWORD");
    assert.equal((await remove({ currentPassword: "demo1234", confirm: "DELETE" })).status, 204);

    assert.equal((await call("/auth/me", { token })).status, 401);
    assert.equal(await login(s.matricule), undefined);
    const row = (await pool.query("select deleted_at, matricule, full_name from users where id = $1", [s.id])).rows[0];
    assert.ok(row.deleted_at);
    assert.equal(row.matricule, null);
    assert.equal(row.full_name, "Deleted user");
    const status = (await pool.query("select status from study_sessions where public_id = $1", [session.data.id])).rows[0].status;
    assert.equal(status, "cancelled");
    await assert.rejects(access(path.join(config.uploadDir, key)));
  });
});
