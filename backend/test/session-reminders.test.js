/**
 * End-to-end tests for session reminders (src/sessions/reminders.js), read back through GET /notifications.
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("session reminders", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  const { sendSessionReminders, REMINDER_LEAD_MINUTES } = await import("../src/sessions/reminders.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  const userId = async (matricule) => (await pool.query("select id from users where matricule = $1", [matricule])).rows[0].id;
  const ids = { sara: await userId("202131012345"), yacine: await userId("202131012346"), lina: await userId("202131012347") };
  const cleanNotifications = () =>
    pool.query("delete from notifications where recipient_id = any($1::bigint[])", [Object.values(ids)]);
  after(async () => {
    server.close();
    await pool.query("update user_settings set notify_reminders = true where user_id = $1", [ids.yacine]);
    await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [created]);
    await cleanNotifications();
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (route === "/sessions" && res.status === 201) created.push(data.id);
    return { status: res.status, data };
  };
  const login = async (matricule) => (await call("/auth/login", { method: "POST", body: { matricule, password: "demo1234" } })).data.token;

  const lina = await login("202131012347");
  const sara = await login("202131012345");
  const yacine = await login("202131012346");
  await cleanNotifications();

  // Lina hosts; each session starts `minutes` from now (2 h apart, so they never overlap).
  const newSession = async (title, minutes, overrides = {}) => {
    const res = await call("/sessions", {
      method: "POST",
      token: lina,
      body: {
        type: "scheduled",
        title,
        description: "Checking the reminders.",
        module: "Algorithmique avancée",
        level: "L2",
        seats: 4,
        duration: 60,
        startsAt: new Date(Date.now() + minutes * 60_000).toISOString(),
        mode: "online",
        meetingLink: "https://meet.google.com/abc-defg-hij",
        visibility: "public",
        ...overrides,
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data;
  };
  const join = async (s, token) => assert.equal((await call(`/sessions/${s.id}/join`, { method: "POST", token })).status, 204);
  const reminders = async (token) =>
    (await call("/notifications", { token })).data.filter((n) => n.kind === "reminder");

  const soon = await newSession("Reminder soon", 20); // inside the 30-minute window
  const later = await newSession("Reminder later", 20 + 3 * 60); // 3 h later: too early for a reminder
  await join(soon, sara);
  await join(later, sara);

  await t.test("the window is 30 minutes", () => {
    assert.equal(REMINDER_LEAD_MINUTES, 30);
  });

  await t.test("host and participants of a session starting soon get one reminder", async () => {
    await sendSessionReminders();
    const [forSara] = await reminders(sara);
    assert.match(forSara.text, /^“Reminder soon” starts at \d\d:\d\d\.$/);
    assert.equal(forSara.href, `/app/classroom/${soon.id}`);
    assert.equal(forSara.read, false);

    const [forLina] = await reminders(lina);
    assert.match(forLina.text, /^Your session “Reminder soon” starts at \d\d:\d\d\.$/);

    assert.deepEqual(await reminders(yacine), []); // not in the session
  });

  await t.test("a session starting later gets none yet", async () => {
    assert.ok((await reminders(sara)).every((n) => !n.text.includes("Reminder later")));
  });

  await t.test("running again never repeats a reminder", async () => {
    await sendSessionReminders();
    await sendSessionReminders();
    assert.equal((await reminders(sara)).length, 1);
    assert.equal((await reminders(lina)).length, 1);
  });

  await t.test("someone who joins after the reminder went out gets theirs on the next run", async () => {
    await join(soon, yacine);
    await sendSessionReminders();
    assert.equal((await reminders(yacine)).length, 1);
    assert.equal((await reminders(sara)).length, 1);
  });

  await t.test("a student who turned reminders off gets none", async () => {
    await pool.query("update user_settings set notify_reminders = false where user_id = $1", [ids.yacine]);
    const other = await newSession("Reminder muted", 10 + 6 * 60);
    await join(other, yacine);
    await sendSessionReminders(7 * 60); // a wide window, so this session is due now
    assert.ok((await reminders(yacine)).every((n) => !n.text.includes("Reminder muted")));
    assert.ok((await reminders(lina)).some((n) => n.text.includes("Reminder muted"))); // the host still gets hers
    await pool.query("update user_settings set notify_reminders = true where user_id = $1", [ids.yacine]);
  });

  await t.test("cancelled sessions get no reminder", async () => {
    const gone = await newSession("Reminder cancelled", 10 + 9 * 60);
    await join(gone, sara);
    assert.equal((await call(`/sessions/${gone.id}`, { method: "DELETE", token: lina })).status, 204);
    await sendSessionReminders(10 * 60);
    assert.ok((await reminders(sara)).every((n) => !n.text.includes("Reminder cancelled")));
  });
});
