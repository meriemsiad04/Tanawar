/**
 * End-to-end tests for /notifications (bell badge, preview pop-up, Notifications page).
 * Same setup as sessions.test.js: a throwaway database with the migrations and seed.sql applied.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = process.env.TEST_DATABASE_URL;

test("notifications API", { skip: !url && "set TEST_DATABASE_URL to run" }, async (t) => {
  process.env.DATABASE_URL = url;
  const { app } = await import("../src/app.js");
  const { pool } = await import("../src/db.js");
  let server;
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  const base = `http://localhost:${server.address().port}/api`;
  const created = [];
  const userId = async (matricule) => (await pool.query("select id from users where matricule = $1", [matricule])).rows[0].id;
  const ids = { sara: await userId("202131012345"), yacine: await userId("202131012346"), lina: await userId("202131012347") };
  after(async () => {
    server.close();
    await pool.query("delete from study_sessions where public_id = any($1::uuid[])", [created]);
    await pool.query("delete from student_ratings where rater_id = $1 and rated_id = $2", [ids.yacine, ids.sara]);
    await pool.query("delete from notifications where recipient_id = any($1::bigint[])", [Object.values(ids)]);
    await pool.end();
  });

  const call = async (route, { method = "GET", body, token, lang } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: {
        ...(body && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(lang && { "Accept-Language": lang }),
      },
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
  await pool.query("delete from notifications where recipient_id = any($1::bigint[])", [Object.values(ids)]);

  // Days 200+ so they never overlap with the sessions of the other test files.
  let day = 200;
  const newSession = async (overrides = {}) =>
    (
      await call("/sessions", {
        method: "POST",
        token: lina,
        body: {
          type: "scheduled",
          title: "Notifications test session",
          description: "Checking the bell.",
          module: "Algorithmique avancée",
          level: "L2",
          seats: 4,
          duration: 60,
          startsAt: new Date(Date.now() + day++ * 24 * 3600_000).toISOString(),
          mode: "online",
          meetingLink: "https://meet.google.com/abc-defg-hij",
          visibility: "private",
          ...overrides,
        },
      })
    ).data;
  const list = async (token, lang) => {
    const res = await call("/notifications", { token, lang });
    assert.equal(res.status, 200);
    return res.data;
  };

  await t.test("needs a signed-in student", async () => {
    assert.equal((await call("/notifications")).status, 401);
    assert.equal((await call("/notifications/read-all", { method: "POST" })).status, 401);
  });

  await t.test("nothing yet: an empty list", async () => {
    assert.deepEqual(await list(sara), []);
  });

  let requestNotification;
  await t.test("the host gets a join request they can answer", async () => {
    const s = await newSession();
    assert.equal((await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: sara })).status, 204);
    const [n] = await list(lina);
    requestNotification = n;
    assert.equal(n.kind, "request");
    assert.equal(n.read, false);
    assert.match(n.text, /asked to join your session “Notifications test session”/);
    assert.equal(n.href, `/app/classroom/${s.id}`);
    assert.equal(n.request.status, "pending");
    assert.equal(typeof n.id, "string");
    assert.ok(!Number.isNaN(new Date(n.createdAt).getTime()));
    assert.deepEqual(await list(sara), []); // only the recipient sees it
  });

  await t.test("approving the request marks it read and tells the student", async () => {
    const r = await call(`/join-requests/${requestNotification.request.id}/approve`, { method: "POST", token: lina });
    assert.equal(r.status, 204);
    const [n] = await list(lina);
    assert.equal(n.id, requestNotification.id);
    assert.equal(n.read, true);
    assert.equal(n.request.status, "approved");

    const [forSara] = await list(sara);
    assert.equal(forSara.kind, "approved");
    assert.match(forSara.text, /approved your request to join “Notifications test session”/);
    assert.equal(forSara.read, false);
  });

  await t.test("a declined request and a cancelled session", async () => {
    const s = await newSession();
    await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: yacine });
    const [req] = await list(lina);
    assert.equal((await call(`/join-requests/${req.request.id}/decline`, { method: "POST", token: lina })).status, 204);
    assert.equal((await list(lina))[0].request.status, "declined");
    const [declined] = await list(yacine);
    assert.equal(declined.kind, "declined");
    assert.match(declined.text, /declined your request/);

    const pub = await newSession({ visibility: "public" });
    assert.equal((await call(`/sessions/${pub.id}/join`, { method: "POST", token: yacine })).status, 204);
    assert.equal((await call(`/sessions/${pub.id}`, { method: "DELETE", token: lina })).status, 204);
    const [cancelled] = await list(yacine);
    assert.equal(cancelled.kind, "declined");
    assert.match(cancelled.text, /cancelled the session/);
  });

  await t.test("a withdrawn request has no buttons", async () => {
    const s = await newSession();
    await call(`/sessions/${s.id}/join-requests`, { method: "POST", token: yacine });
    assert.equal((await call(`/sessions/${s.id}/join-requests`, { method: "DELETE", token: yacine })).status, 204);
    const [n] = await list(lina);
    assert.equal(n.request, undefined);
    assert.match(n.text, /cancelled the request/);
  });

  await t.test("a rating shows its stars", async () => {
    await pool.query("select * from rate_student($1, $2, 4)", [ids.yacine, ids.sara]);
    const [n] = await list(sara);
    assert.equal(n.kind, "rating");
    assert.match(n.text, /rated you 4★/);
    assert.equal(n.href, "/app/profile");
  });

  await t.test("written in the student's language (Accept-Language)", async () => {
    const [fr] = await list(sara, "fr");
    assert.match(fr.text, /vous a donné 4★/);
    const [ar] = await list(sara, "ar-DZ");
    assert.match(ar.text, /قيّمك .+ بـ 4★/);
    const [approved] = (await list(sara, "fr")).filter((n) => n.kind === "approved");
    assert.match(approved.text, /a accepté votre demande pour rejoindre « Notifications test session »/);
    assert.match((await list(sara, "de"))[0].text, /rated you 4★/); // unknown language: English
  });

  await t.test("newest first", async () => {
    const created = (await list(sara)).map((n) => Number(n.id));
    assert.deepEqual(created, [...created].sort((a, b) => b - a));
  });

  await t.test("mark one as read: only your own", async () => {
    const [n] = await list(sara);
    assert.equal((await call(`/notifications/${n.id}/read`, { method: "POST", token: lina })).status, 404);
    assert.equal((await list(sara))[0].read, false);
    assert.equal((await call(`/notifications/${n.id}/read`, { method: "POST", token: sara })).status, 204);
    assert.equal((await list(sara))[0].read, true);
    assert.equal((await call(`/notifications/${n.id}/read`, { method: "POST", token: sara })).status, 204); // again: fine
    assert.equal((await call("/notifications/abc/read", { method: "POST", token: sara })).status, 404);
    assert.equal((await call("/notifications/999999999/read", { method: "POST", token: sara })).status, 404);
  });

  await t.test("mark all as read: only your own", async () => {
    assert.ok((await list(yacine)).some((n) => !n.read));
    assert.equal((await call("/notifications/read-all", { method: "POST", token: sara })).status, 204);
    assert.ok((await list(sara)).every((n) => n.read));
    assert.ok((await list(yacine)).some((n) => !n.read)); // Yacine's untouched
  });

  await t.test("notifications the student turned off are not created", async () => {
    await pool.query("update user_settings set notify_achievements = false where user_id = $1", [ids.lina]);
    try {
      const before = (await list(lina)).length;
      await pool.query("select * from rate_student($1, $2, 5)", [ids.sara, ids.lina]);
      assert.equal((await list(lina)).length, before);
    } finally {
      await pool.query("update user_settings set notify_achievements = true where user_id = $1", [ids.lina]);
      await pool.query("delete from student_ratings where rater_id = $1 and rated_id = $2", [ids.sara, ids.lina]);
    }
  });
});
