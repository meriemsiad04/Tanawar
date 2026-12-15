/** Shared by the announcements / feedback / analytics tests: an HTTP caller, logins and operators with chosen permissions. */
import bcrypt from "bcryptjs";

export async function start(t) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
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
    const type = res.headers.get("content-type") ?? "";
    return {
      status: res.status,
      headers: res.headers,
      // ignoreBOM: keep the byte-order mark of a CSV so tests can check it.
      data: type.includes("json") ? await res.json() : type.includes("csv") ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer()) : null,
    };
  };
  const login = async (matricule, password) => (await call("/auth/login", { body: { matricule, password } })).data?.token;
  const run = Date.now();

  /**
   * An active operator holding exactly `permissions`, created straight in the database (the e-mail invitation flow is
   * tested in operators.test.js; here only the authorization of each endpoint matters).
   */
  const superToken = await login("100000000001", "admin1234");
  let n = 0;
  const operator = async (permissions) => {
    const matricule = String(400000000000 + (run % 100000000) * 10 + n++);
    const hash = await bcrypt.hash("operator123", 4);
    const { rows } = await pool.query(
      `insert into users (email, full_name, matricule, password_hash, role, verification_status, email_verified_at)
       values ($1, 'Test Operator', $2, $3, 'admin', 'approved', now()) returning id`,
      [`op${matricule}@example.com`, matricule, hash],
    );
    await pool.query("insert into operators (user_id, role, status, permissions, activated_at) values ($1, 'admin', 'active', $2, now())", [
      rows[0].id, permissions,
    ]);
    return login(matricule, "operator123");
  };

  /** A fresh approved student (its own 24-hour feedback allowance). */
  const student = async () => {
    const matricule = String(300000000000 + (run % 100000000) * 10 + n++);
    const hash = await bcrypt.hash("student123", 4);
    await pool.query(
      `insert into users (email, full_name, matricule, password_hash, verification_status, email_verified_at)
       values ($1, 'Test Student', $2, $3, 'approved', now())`,
      [`st${matricule}@example.com`, matricule, hash],
    );
    return { matricule, token: await login(matricule, "student123") };
  };

  return { call, login, run, pool, superToken, operator, student, close: async () => { server.close(); await pool.end(); } };
}
