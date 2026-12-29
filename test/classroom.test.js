/* Google Classroom (server/classroom.js, server/connectors.js): the sign-in,
   what the tools say, and what happens when a school or Google says no.
   No network: Google is faked. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const shared = require("../server/shared");
const connectors = require("../server/connectors");
const classroom = require("../server/classroom");

const HEADERS = { host: "lumina.example" };
const NOW = Date.UTC(2026, 11, 29, 6, 0);   /* 13:00 in Bangkok */
const json = function (body, status) { return new Response(JSON.stringify(body), { status: status || 200, headers: { "Content-Type": "application/json" } }); };

const DATA = {
  "courses": { courses: [{ id: "1", name: "Physics M.5", section: "5/2", alternateLink: "https://classroom.google.com/c/1" }, { id: "2", name: "English" }, { id: "3", name: "Closed club" }] },
  "courses/1/courseWork": { courseWork: [
    { id: "a", title: "Forces worksheet", dueDate: { year: 2026, month: 12, day: 30 }, dueTime: { hours: 16, minutes: 59 }, maxPoints: 10, alternateLink: "https://classroom.google.com/c/1/a/a" },
    { id: "b", title: "Old lab", dueDate: { year: 2026, month: 12, day: 20 }, maxPoints: 20 },
    { id: "c", title: "Energy quiz", dueDate: { year: 2026, month: 12, day: 18 }, maxPoints: 10 },
    { id: "d", title: "Far away project", dueDate: { year: 2027, month: 3, day: 1 } }
  ] },
  "courses/1/courseWork/-/studentSubmissions": { studentSubmissions: [
    { courseWorkId: "a", state: "CREATED" }, { courseWorkId: "b", state: "CREATED", late: true },
    { courseWorkId: "c", state: "RETURNED", assignedGrade: 8 }, { courseWorkId: "d", state: "NEW" }
  ] },
  "courses/2/courseWork": { courseWork: [{ id: "e", title: "Read chapter 4", creationTime: "2026-12-28T01:00:00Z" }] },
  "courses/2/courseWork/-/studentSubmissions": { studentSubmissions: [{ courseWorkId: "e", state: "CREATED" }] },
  "courses/1/courseWork/a": { id: "a", title: "Forces worksheet", description: "Do questions 1 to 5.", dueDate: { year: 2026, month: 12, day: 30 }, dueTime: { hours: 16, minutes: 59 }, maxPoints: 10,
    materials: [{ driveFile: { driveFile: { id: "drv1", title: "forces.pdf", alternateLink: "https://drive.google.com/file/d/drv1" } } }, { link: { url: "https://example.com/v", title: "Newton" } }] },
  "courses/1/courseWork/a/studentSubmissions": { studentSubmissions: [{ state: "CREATED", assignmentSubmission: {} }] },
  "courses/1/announcements": { announcements: [{ text: "Bring a calculator", creationTime: "2026-12-28T02:00:00Z" }] },
  "courses/2/announcements": {},
  "courses/1/courseWorkMaterials": { courseWorkMaterial: [{ title: "Slides 4", creationTime: "2026-12-27T02:00:00Z", materials: [{ youtubeVideo: { id: "x", title: "Gravity", alternateLink: "https://youtu.be/x" } }] }] },
  "courses/2/courseWorkMaterials": {}
};

function google(t, more) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async function (url, init) {
    const u = new URL(url), path = u.pathname.replace("/v1/", "");
    calls.push({ url: u, method: (init && init.method) || "GET", auth: init && init.headers && init.headers.Authorization });
    const own = more && more(u, init);
    if (own) return own;
    if (u.hostname !== "classroom.googleapis.com") return new Response("no", { status: 404 });
    if (/^courses\/3\//.test(path)) return json({ error: { code: 403, message: "The caller does not have permission" } }, 403);
    return DATA[path] ? json(DATA[path]) : json({ error: { message: "Requested entity was not found." } }, 404);
  });
  return calls;
}
const ask = function (name, args, tz) { return classroom.call("tok", name, args, { now: NOW, tz: tz === undefined ? "Asia/Bangkok" : tz }); };

test("what's due: only what's still to do, soonest first, in the reader's own time", async function (t) {
  const calls = google(t);
  const out = await ask("classroom_work", {});
  assert.match(out, /Forces worksheet[\s\S]*due: Wed, 30 Dec 2026, 23:59 \(Asia\/Bangkok\)/);
  assert.ok(out.indexOf("Forces worksheet") < out.indexOf("Read chapter 4"), "no due date comes last");
  assert.doesNotMatch(out, /Old lab|Energy quiz|Far away/);
  assert.match(out, /class_id: 1 {2}work_id: a/);
  assert.match(out, /Couldn't read: Closed club/, "a class that refuses is named, and doesn't stop the rest");
  assert.ok(calls.every(function (c) { return c.method === "GET" && c.auth === "Bearer tok"; }), "it only ever reads");
});

test("missing, graded, one class by part of its name, and one that doesn't exist", async function (t) {
  google(t);
  const missing = await ask("classroom_work", { show: "missing" });
  assert.match(missing, /Old lab[\s\S]*status: missing, late/);
  assert.doesNotMatch(missing, /Forces|Energy/);
  const graded = await ask("classroom_work", { show: "graded", class: "physics" });
  assert.match(graded, /Energy quiz[\s\S]*grade: 8 \/ 10/);
  assert.doesNotMatch(graded, /Couldn't read/);
  assert.match(await ask("classroom_work", { show: "due", days: 1, class: "3" }).catch(function (e) { return e.message; }), /does not have permission/);
  await assert.rejects(ask("classroom_work", { class: "chemistry" }), /No class matches “chemistry”\. The classes are: Physics M\.5, English, Closed club/);
  assert.equal(await ask("classroom_work", { show: "graded", class: "english" }), "There are no grades in the last 60 days.");
});

test("one assignment, announcements and materials", async function (t) {
  google(t);
  const one = await ask("classroom_read", { class_id: "1", work_id: "a" });
  assert.match(one, /Do questions 1 to 5\./);
  assert.match(one, /file: forces\.pdf https:\/\/drive\.google\.com\/file\/d\/drv1 \(Drive id drv1\)/);
  assert.match(one, /link: Newton https:\/\/example\.com\/v/);
  assert.match(await ask("classroom_announcements", {}), /class: Physics M\.5[\s\S]*Bring a calculator/);
  assert.match(await ask("classroom_materials", { class: "physics" }), /Slides 4[\s\S]*video: Gravity/);
  assert.match(await ask("classroom_classes", {}), /Physics M\.5\n {2}id: 1\n {2}section: 5\/2/);
  /* an id from the model can't leave the path it belongs to */
  await assert.rejects(ask("classroom_read", { class_id: "../../x?y=", work_id: "a" }), /not found/);
});

test("an unknown time zone falls back to UTC instead of failing", async function (t) {
  google(t);
  assert.match(await ask("classroom_work", { timezone: "Mars/Base" }), /16:59 \(UTC\)/);
});

test("what went wrong is said in words the person can act on", async function (t) {
  let answer;
  google(t, function () { return answer; });
  answer = json({ error: { message: "Google Classroom API has not been used in project 1 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } }, 403);
  await assert.rejects(ask("classroom_classes"), /Google Classroom API is off/);
  answer = json({ error: { message: "Request had insufficient authentication scopes." } }, 403);
  await assert.rejects(ask("classroom_classes"), /tick every box/);
  answer = json({ error: { message: "Invalid Credentials" } }, 401);
  await assert.rejects(ask("classroom_classes"), /Connect it again/);
});

test("every permission it asks for is read-only", function () {
  classroom.SCOPES.filter(function (s) { return /classroom/.test(s); }).forEach(function (s) { assert.match(s, /\.readonly$/); });
  assert.equal(classroom.SCOPES.length, 6);
  assert.ok(classroom.TOOLS.every(function (x) { return /^classroom_/.test(x.name) && x.name.length <= 64 && x.parameters.type === "object"; }));
});

/* the whole way round: connect, come back from Google, read, disconnect */
function server(t, o) {
  const env = { LUMINA_CONNECTOR_KEY: "11".repeat(32), SUPABASE_SERVICE_ROLE_KEY: "test", GOOGLE_CLIENT_ID: o.client ? "gid" : "", GOOGLE_CLIENT_SECRET: o.client ? "gsecret" : "" }, was = {};
  Object.keys(env).forEach(function (k) { was[k] = process.env[k]; process.env[k] = env[k]; });
  t.after(function () { Object.keys(was).forEach(function (k) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; }); });
  t.mock.method(shared, "identify", async function () { return { ok: true, account: { id: "u1", plan: "pro" } }; });
  const db = { rows: o.rows || [], revoked: 0 };
  google(t, function (u, init) {
    const body = init && init.body ? String(init.body) : "";
    if (/lumina_connectors/.test(u.pathname)) {
      if (init && init.method === "POST") { const row = Object.assign({ id: "r" + (db.rows.length + 1) }, JSON.parse(body)); db.rows.push(row); return json([row], 201); }
      if (init && init.method === "DELETE") {
        const id = (u.searchParams.get("id") || "").replace("eq.", ""), url = (u.searchParams.get("url") || "").replace("eq.", "");
        const gone = db.rows.filter(function (r) { return id ? r.id === id : r.url === url; });
        db.rows = db.rows.filter(function (r) { return gone.indexOf(r) < 0; });
        return json(gone);
      }
      return json(db.rows);
    }
    if (u.href === "https://oauth2.googleapis.com/token") { db.token = new URLSearchParams(body); return json({ access_token: "at", refresh_token: "rt", expires_in: 3600, scope: o.scope || classroom.SCOPES.join(" ") }); }
    if (u.pathname === "/revoke") { db.revoked++; return json({}); }
    if (u.hostname === "openidconnect.googleapis.com") return json({ email: "student@school.example" });
    return null;
  });
  db.api = function (method, body, q) { return connectors.api(method, new URLSearchParams(q || ""), body, "Bearer x", HEADERS); };
  return db;
}
const CONNECT = { kind: "mcp", url: classroom.URL, label: "Google Classroom" };

test("connect, sign in, read in a chat, disconnect", async function (t) {
  const db = server(t, { client: true });
  const a = await db.api("POST", CONNECT);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const u = new URL(a.body.url);
  assert.equal(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(u.searchParams.get("scope"), classroom.SCOPES.join(" "));
  assert.doesNotMatch(u.searchParams.get("scope"), /gmail|drive|calendar/, "it doesn't ask for mail or files");
  assert.match(u.searchParams.get("prompt"), /select_account/);
  const back = await connectors.callback(new URLSearchParams({ code: "c", state: u.searchParams.get("state") }), HEADERS);
  assert.match(back.html, /Google Classroom is connected/);
  assert.equal(db.token.get("client_id"), "gid");
  assert.deepEqual([db.rows[0].kind, db.rows[0].url, db.rows[0].account], ["mcp", classroom.URL, "student@school.example"], "an ordinary row: no database change needed");

  const got = await db.api("GET");
  const card = got.body.catalog.find(function (c) { return c.id === "classroom"; });
  assert.equal(card.app, false);
  assert.equal(got.body.connectors[0].url, card.url, "every app finds it by the catalog's address");
  assert.ok(!JSON.stringify(got.body).includes("rt\""), "no token in the answer");

  /* a chat: the model asks for the homework and gets it */
  let sent = null, round = 0;
  const handled = await connectors.chatWithTools({
    account: { id: "u1", plan: "pro" }, model: "lumina-flash", payload: { messages: [{ role: "user", content: "What's due?" }] }, tz: "Asia/Bangkok",
    res: { writeHead: function () {}, write: function () {}, end: function () {}, setHeader: function () {} }, sseHeaders: {}, sendJSON: function (_, status, body) { sent = body; },
    bill: { charge: async function () { return null; } },
    callUpstream: async function (body) {
      round++;
      if (round === 1) {
        assert.ok(body.tools.some(function (x) { return x.function.name === "classroom_work"; }));
        return json({ choices: [{ message: { role: "assistant", content: "", tool_calls: [{ id: "1", type: "function", function: { name: "classroom_work", arguments: '{"show":"all","days":365}' } }] } }] });
      }
      assert.match(JSON.stringify(body.messages), /Forces worksheet/);
      return json({ choices: [{ message: { role: "assistant", content: "Forces worksheet is due." } }] });
    }
  });
  assert.equal(handled, true);
  assert.equal(round, 2);
  assert.match(JSON.stringify(sent), /Forces worksheet is due/);

  await db.api("DELETE", null, "id=" + db.rows[0].id);
  assert.equal(db.rows.length, 0);
  assert.equal(db.revoked, 1, "Google is told to forget the sign-in");
});

test("disconnecting Classroom leaves Google Workspace signed in", async function (t) {
  const db = server(t, { client: true, rows: [{ id: "g", kind: "google", secret: "" }] });
  db.rows.push({ id: "c", kind: "mcp", url: classroom.URL, secret: "" });
  await db.api("DELETE", null, "id=c");
  assert.equal(db.revoked, 0);
  assert.equal(db.rows.length, 1);
});

test("boxes left unticked at Google: nothing is saved, and the page says what to do", async function (t) {
  const db = server(t, { client: true, scope: "openid email" });
  const u = new URL((await db.api("POST", CONNECT)).body.url);
  const back = await connectors.callback(new URLSearchParams({ code: "c", state: u.searchParams.get("state") }), HEADERS);
  assert.match(back.html, /Not connected[\s\S]*tick every box/);
  assert.equal(db.rows.length, 0);
});

test("no Google client on the server: your own works, and none says so", async function (t) {
  const db = server(t, {});
  assert.equal((await db.api("GET")).body.catalog.find(function (c) { return c.id === "classroom"; }).app, true);
  const none = await db.api("POST", CONNECT);
  assert.deepEqual([none.status, none.body.error.code], [503, "app_required"]);
  const own = await db.api("POST", Object.assign({ app: { client_id: "mine.apps.googleusercontent.com", client_secret: "GOCSPX-mine" } }, CONNECT));
  const u = new URL(own.body.url);
  assert.equal(u.searchParams.get("client_id"), "mine.apps.googleusercontent.com");
  await connectors.callback(new URLSearchParams({ code: "c", state: u.searchParams.get("state") }), HEADERS);
  assert.equal(db.token.get("client_secret"), "GOCSPX-mine");
  assert.equal(db.rows.length, 1);
});
