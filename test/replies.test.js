/* Replies that finish on the server (server/replies.js), against the real
   SQL in supabase/migrations/20261222000000_lumina_replies.sql. The model
   and Supabase's HTTP side are faked; the app's connection is a real
   socket, so "closing the app" here really closes it.                   */
"use strict";

process.env.LUMINA_REPLY_BEAT_MS = "60";
process.env.LUMINA_REPLY_NOTIFY_MS = "250";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const { load, json, SUPA_URL } = require("./helpers");
const pg = require("./pg");

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const TOKENS = { "tok-pro-a": A, "tok-free-b": B };
const MIGRATIONS = ["20261201000000_lumina_usage.sql", "20261202010000_lumina_conversations.sql", "20261222000000_lumina_replies.sql"];
const MSG = [{ role: "user", content: "tell me a story" }];

function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
async function until(fn, what, ms) {
  const end = Date.now() + (ms || 8000);
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting for " + what);
    await wait(40);
  }
}
function fails(fn, re) { assert.throws(fn, function (e) { return e.sqlError && re.test(e.message); }); }

/* a model that writes `words` one at a time; "BREAK" drops the connection */
function model(words, ms) {
  const enc = new TextEncoder();
  let i = 0;
  let cancelled = false;
  const r = new Response(new ReadableStream({
    pull: async function (c) {
      if (i >= words.length) { c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); return; }
      await wait(ms || 5);
      if (cancelled) return;
      const w = words[i++];
      if (w === "BREAK") { c.error(new Error("upstream reset")); return; }
      c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ index: 0, delta: { content: w } }] }) + "\n\n"));
    },
    cancel: function () { cancelled = true; r.wasCancelled = true; }
  }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  return r;
}

test("replies that finish on the server", { skip: pg.skip }, async function (t) {
  const db = pg.start(t, MIGRATIONS, [A, B]);
  const env = load({ SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test" });
  const base = globalThis.fetch;
  let tableMissing = false;
  const plans = { [A]: "pro", [B]: "free" };

  /* Supabase over HTTP: rpc and the reply row go to the real database */
  globalThis.fetch = async function (input, init) {
    const url = new URL(String(input));
    if (url.origin !== SUPA_URL) return base(input, init);
    init = init || {};
    const h = new Headers(init.headers || {});
    const tok = (h.get("authorization") || "").replace(/^Bearer /, "");
    const service = h.get("apikey") === "sb_secret_test";
    if (url.pathname === "/auth/v1/user") {
      const id = TOKENS[tok];
      return id ? json(200, { id: id, email: "x@example.com", app_metadata: { plan: plans[id] } }) : json(401, {});
    }
    const admin = /^\/auth\/v1\/admin\/users\/(.+)$/.exec(url.pathname);
    if (admin) return json(200, { id: admin[1], app_metadata: { plan: plans[admin[1]] } });
    const rpc = /^\/rest\/v1\/rpc\/(lumina_repl.+)$/.exec(url.pathname);
    if (rpc) {
      if (tableMissing) return json(404, { code: "PGRST202", message: "Could not find the function" });
      const r = await db.rpc(rpc[1], JSON.parse(init.body || "{}"), service ? "service" : TOKENS[tok] || "anon");
      return json(r.status, r.body);
    }
    if (url.pathname === "/rest/v1/lumina_replies") {
      const id = url.searchParams.get("id").slice(3), uid = url.searchParams.get("user_id").slice(3);
      const x = db.sql("select coalesce(json_agg(r), '[]') from (select * from lumina_replies where id = '" + id + "' and user_id = '" + uid + "') r;");
      return json(200, JSON.parse(x.join("\n")));
    }
    if (url.pathname === "/rest/v1/lumina_errors") return new Response(null, { status: 201 });
    return base(input, init);
  };
  t.after(function () { globalThis.fetch = base; });

  const { mock, shared } = env;
  const chat = env.handler("chat.js");
  const replies = require("../server/replies");
  const told = [];
  require("../server/tasks").notify = async function (user, m) { told.push(Object.assign({ user: user }, m)); };

  const server = http.createServer(function (req, res) { chat(req, res); });
  await new Promise(function (r) { server.listen(0, "127.0.0.1", r); });
  t.after(function () { server.closeAllConnections(); server.close(); });
  const port = server.address().port;

  /* a raw client, so a test can hang up in the middle */
  function send(token, body, id) {
    const rid = id || crypto.randomUUID();
    const out = { id: rid, text: "", status: 0, headers: null };
    out.done = new Promise(function (resolve) {
      const req = http.request({ host: "127.0.0.1", port: port, path: "/api/chat", method: "POST", agent: false,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token } }, function (res) {
        out.status = res.statusCode; out.headers = res.headers; out.res = res;
        res.on("data", function (d) { out.text += d; });
        res.on("end", resolve); res.on("close", resolve); res.on("error", resolve);
      });
      req.on("error", resolve);
      out.hangUp = function () { req.destroy(); };
      req.end(JSON.stringify(Object.assign({ model: "lumina-comet", messages: MSG, stream: true, reply: { id: rid, conversation: "c1", title: "Story" } }, body || {})));
    });
    return out;
  }
  function row(id) { const x = db.sql("select row_to_json(r) from lumina_replies r where id = '" + id + "';"); return x.length ? JSON.parse(x.join("\n")) : null; }
  function used(uid) { return Number(db.sql("select coalesce(sum(messages), 0) from lumina_usage where user_id = '" + uid + "';")[0]); }
  function ended(id) { return until(function () { const r = row(id); return r && r.status !== "running" ? r : null; }, "the reply to end"); }
  t.beforeEach(function () { db.sql("delete from lumina_replies; delete from lumina_usage;"); told.length = 0; tableMissing = false; mock.nvidiaCalls.length = 0; });

  await t.test("an app that stays open gets the same stream, and the reply is saved", async function () {
    mock.nvidia = function () { return model(["Once ", "upon ", "a time."]); };
    const s = send("tok-pro-a");
    await s.done;
    assert.equal(s.status, 200);
    assert.equal(s.headers["x-lumina-reply"], s.id);
    assert.match(s.text, /Once .*upon .*a time\..*\[DONE\]/s);
    const r = row(s.id);
    assert.equal(r.status, "done");
    assert.equal(r.content, "Once upon a time.");
    assert.equal(r.request, null, "the message isn't kept once the reply is there");
    assert.equal(used(A), 2);
  });

  await t.test("closing the app part way: the reply is finished anyway, and a notification goes out", async function () {
    mock.nvidia = function () { return model(["One ", "two ", "three ", "four ", "[[done: 1]] ", "five."], 60); };
    const s = send("tok-pro-a", { reply: { id: crypto.randomUUID(), conversation: "c9", title: "Counting", source: "web" } });
    await until(function () { return /two/.test(s.text); }, "two words");
    s.hangUp();
    const id = JSON.parse(db.sql("select json_agg(id) from lumina_replies;")[0])[0];
    const r = await ended(id);
    assert.equal(r.status, "done");
    assert.equal(r.content, "One two three four [[done: 1]] five.");
    await until(function () { return told.length; }, "a notification");
    assert.equal(told.length, 1);
    assert.equal(told[0].user, A);
    assert.equal(told[0].title, "Counting");
    assert.equal(told[0].body, "One two three four five.");
    assert.equal(told[0].url, "/index.html#chat=c9");
    assert.equal(told[0].to, "web");
    await replies.tick();
    assert.equal(told.length, 1, "told once");
    assert.equal(used(A), 2);
  });

  await t.test("a phone that stops reading doesn't hold the reply up", async function () {
    const big = "x".repeat(60000);
    mock.nvidia = function () { return model(new Array(60).fill(big), 1); };
    const s = send("tok-pro-a");
    await until(function () { return s.res; }, "the response");
    s.res.pause();
    const r = await until(function () { const x = JSON.parse(db.sql("select coalesce(json_agg(json_build_object('s', status, 'n', length(content))), '[]') from lumina_replies;")[0])[0]; return x && x.s === "done" ? x : null; }, "the end", 15000);
    assert.equal(r.n, 400000, "and it's capped");
    s.hangUp();
  });

  await t.test("the same message sent twice is one reply and one charge", async function () {
    mock.nvidia = function () { return model(["Hello ", "there."], 60); };
    const one = send("tok-pro-a");
    await until(function () { return row(one.id); }, "the reply to start");
    const two = send("tok-pro-a", {}, one.id);
    await two.done;
    assert.equal(two.status, 409);
    assert.equal(JSON.parse(two.text).error.code, "reply_exists");
    await one.done;
    const three = send("tok-pro-a", {}, one.id);
    await three.done;
    assert.equal(JSON.parse(three.text).error.status, "done");
    assert.equal(mock.nvidiaCalls.length, 1);
    assert.equal(used(A), 2);
  });

  await t.test("someone else's id gives nothing away", async function () {
    mock.nvidia = function () { return model(["secret"]); };
    const one = send("tok-pro-a");
    await one.done;
    const two = send("tok-free-b", { model: "lumina-flash" }, one.id);
    await two.done;
    assert.equal(two.status, 409);
    assert.doesNotMatch(two.text, /secret/);
    assert.equal(used(B), 0);
  });

  await t.test("Stop ends it on the server; the text so far stays and nobody is notified", async function () {
    let up;
    mock.nvidia = function () { up = model(new Array(200).fill("la "), 30); return up; };
    const s = send("tok-pro-a");
    await until(function () { return /la/.test(s.text); }, "some text");
    s.hangUp();
    const r0 = await db.rpc("lumina_reply_stop", { p_id: s.id }, A);
    assert.equal(r0.body, "running");
    const r = await ended(s.id);
    assert.equal(r.status, "stopped");
    assert.ok(r.content.startsWith("la "));
    assert.equal(used(A), 2, "a reply you stopped yourself keeps its charge");
    await wait(400);
    await replies.tick();
    assert.equal(told.length, 0);
  });

  await t.test("no answer: it fails, says why and gives the units back", async function () {
    mock.nvidia = function () { return json(503, { error: "overloaded" }); };
    const s = send("tok-pro-a");
    await s.done;
    assert.equal(s.status, 503);
    const r = row(s.id);
    assert.equal(r.status, "failed");
    assert.equal(r.error_code, "http_503");
    assert.match(r.error, /busy right now/);
    assert.equal(r.refunded, true);
    assert.equal(used(A), 0);
  });

  await t.test("the model breaks off: the tick writes the rest from where it stopped", async function () {
    let n = 0;
    mock.nvidia = function () { return n++ === 0 ? model(["The first ", "half", "BREAK"]) : model([" and the ", "second half."]); };
    const s = send("tok-pro-a");
    await s.done;
    assert.match(s.text, /"lumina_status":"continues"/);
    assert.doesNotMatch(s.text, /upstream_error/);
    assert.equal(row(s.id).status, "running");
    /* two ticks at once: only one of them gets it */
    await Promise.all([replies.tick(), replies.tick()]);
    const r = row(s.id);
    assert.equal(r.status, "done");
    assert.equal(r.content, "The first half and the second half.");
    assert.equal(r.attempts, 2);
    assert.equal(mock.nvidiaCalls.length, 2);
    const msgs = mock.nvidiaCalls[1].messages;
    assert.equal(msgs[msgs.length - 2].content, "The first half");
    assert.match(msgs[msgs.length - 1].content, /exactly where it stopped/);
    assert.equal(used(A), 2, "carrying on costs nothing extra");
  });

  await t.test("the function dies before any text: the tick starts it again, three times at most", async function () {
    const id = crypto.randomUUID();
    const req = { model: "lumina-comet", messages: MSG, stream: true };
    await db.rpc("lumina_reply_start", { p_id: id, p_user: A, p_app: "chat", p_conversation: "c1", p_title: "T", p_model: "lumina-comet", p_request: req, p_cost: 2, p_limit: 600, p_max_active: 6 }, "service");
    await replies.tick();
    assert.equal(mock.nvidiaCalls.length, 0, "a fresh one is left alone");
    db.sql("update lumina_replies set beat_at = now() - interval '2 minutes';");
    mock.nvidia = function () { return json(503, {}); };
    await replies.tick();
    assert.equal(row(id).status, "running");
    await replies.tick();
    const r = row(id);
    assert.equal(r.attempts, 3);
    assert.equal(r.status, "failed");
    assert.equal(used(A), 0);
  });

  await t.test("a slow function that was replaced can't write over the new one", async function () {
    const id = crypto.randomUUID();
    const st = (await db.rpc("lumina_reply_start", { p_id: id, p_user: A, p_app: "chat", p_conversation: "c1", p_title: "T", p_model: "lumina-comet", p_request: { a: 1 }, p_cost: 2, p_limit: 600, p_max_active: 6 }, "service")).body;
    db.sql("update lumina_replies set beat_at = now() - interval '2 minutes';");
    const got = (await db.rpc("lumina_replies_claim", {}, "service")).body;
    assert.equal(got.length, 1);
    assert.equal((await db.rpc("lumina_reply_beat", { p_id: id, p_run: st.run, p_content: "old", p_reasoning: null, p_meta: null }, "service")).body, "lost");
    assert.equal((await db.rpc("lumina_reply_finish", { p_id: id, p_run: st.run, p_status: "done", p_content: "old", p_reasoning: "", p_meta: {}, p_error: null, p_code: null, p_refund: true }, "service")).body, false);
    assert.equal(row(id).content, "");
    assert.equal(used(A), 2, "and it can't hand the units back either");
  });

  await t.test("with connectors on, a dead reply is never repeated: it fails and is refunded", async function () {
    const id = crypto.randomUUID();
    await db.rpc("lumina_reply_start", { p_id: id, p_user: A, p_app: "chat", p_conversation: "c1", p_title: "T", p_model: "lumina-comet", p_request: null, p_cost: 2, p_limit: 600, p_max_active: 6 }, "service");
    db.sql("update lumina_replies set beat_at = now() - interval '2 minutes';");
    await replies.tick();
    const r = row(id);
    assert.equal(r.status, "failed");
    assert.equal(r.error_code, "interrupted");
    assert.equal(used(A), 0);
    assert.equal(mock.nvidiaCalls.length, 0);
  });

  await t.test("limits: Free is Flash only, two at a time, and stops at the daily limit", async function () {
    mock.nvidia = function () { return model(new Array(100).fill("a "), 40); };
    const no = send("tok-free-b");
    await no.done;
    assert.equal(no.status, 403);
    const one = send("tok-free-b", { model: "lumina-flash" });
    const two = send("tok-free-b", { model: "lumina-flash" });
    await until(function () { return row(one.id) && row(two.id); }, "both to start");
    const three = send("tok-free-b", { model: "lumina-flash" });
    await three.done;
    assert.equal(three.status, 429);
    assert.equal(JSON.parse(three.text).error.code, "too_many_replies");
    assert.equal(used(B), 2, "a refused message isn't charged");
    one.hangUp(); two.hangUp();
    await db.rpc("lumina_reply_stop", { p_id: one.id }, B);
    await db.rpc("lumina_reply_stop", { p_id: two.id }, B);
    await ended(one.id); await ended(two.id);
    db.sql("update lumina_usage set messages = 40 where user_id = '" + B + "';");
    const over = send("tok-free-b", { model: "lumina-flash" });
    await over.done;
    assert.equal(over.status, 429);
    assert.equal(JSON.parse(over.text).error.code, "usage_limit");
    assert.equal(used(B), 40);
  });

  await t.test("a burst can't slip past the cap", async function () {
    const args = function () { return { p_id: crypto.randomUUID(), p_user: B, p_app: "chat", p_conversation: null, p_title: null, p_model: "lumina-flash", p_request: null, p_cost: 1, p_limit: 40, p_max_active: 2 }; };
    const all = await Promise.all([1, 2, 3, 4, 5, 6].map(function () { return db.rpc("lumina_reply_start", args(), "service"); }));
    assert.equal(all.filter(function (r) { return r.body.state === "new"; }).length, 2);
    assert.equal(used(B), 2);
  });

  await t.test("?wait= answers when the reply ends, only to its owner", async function () {
    mock.nvidia = function () { return model(["slow ", "answer"], 120); };
    const s = send("tok-pro-a");
    await until(function () { return row(s.id); }, "the reply to start");
    s.hangUp();
    const other = await replies.wait(s.id, "Bearer tok-free-b", { ms: 100, every: 30 });
    assert.equal(other.status, 404);
    const early = await replies.wait(s.id, "Bearer tok-pro-a", { ms: 1, every: 30 });
    assert.equal(early.body.reply.status, "running");
    const r = await replies.wait(s.id, "Bearer tok-pro-a", { every: 30 });
    assert.equal(r.body.reply.status, "done");
    assert.equal(r.body.reply.content, "slow answer");
  });

  await t.test("without the migration, chat works as before and says nothing was saved", async function () {
    tableMissing = true;
    mock.nvidia = function () { return model(["still here"]); };
    const s = send("tok-pro-a");
    await s.done;
    assert.equal(s.status, 200);
    assert.equal(s.headers["x-lumina-reply"], undefined);
    assert.match(s.text, /still here/);
  });

  await t.test("the database keeps each user to their own replies", async function () {
    db.sql("insert into lumina_replies (id, user_id, model, content, request) values ('" + crypto.randomUUID() + "', '" + A + "', 'lumina-comet', 'mine', '{}');");
    const id = db.sql("select id from lumina_replies;")[0];
    assert.deepEqual(db.sql("select content from lumina_replies;", A), ["mine"]);
    assert.deepEqual(db.sql("select content from lumina_replies;", B), []);
    fails(function () { db.sql("select content from lumina_replies;", "anon"); }, /permission denied/);
    fails(function () { db.sql("select request from lumina_replies;", A); }, /permission denied/);
    fails(function () { db.sql("select run_id from lumina_replies;", A); }, /permission denied/);
    fails(function () { db.sql("update lumina_replies set content = 'x';", A); }, /permission denied/);
    fails(function () { db.sql("insert into lumina_replies (id, user_id, model) values (gen_random_uuid(), '" + A + "', 'm');", A); }, /permission denied/);
    fails(function () { db.sql("delete from lumina_replies;", A); }, /permission denied/);
    for (const fn of ["lumina_replies_claim()", "lumina_replies_expire()", "lumina_replies_to_notify()", "lumina_replies_tidy()"]) {
      fails(function () { db.sql("select " + fn + ";", A); }, /permission denied/);
    }
    fails(function () { db.sql("select lumina_reply_start(gen_random_uuid(), '" + A + "', 'chat', null, null, 'm', null, 1, null, 99);", A); }, /permission denied/);
    db.sql("select lumina_reply_stop('" + id + "');", B);
    assert.deepEqual(db.sql("select stop from lumina_replies;"), ["f"], "B can't stop A's reply");
    db.sql("insert into lumina_apns_tokens (token, user_id) values ('" + "a".repeat(64) + "', '" + A + "');");
    assert.deepEqual(db.sql("select token from lumina_apns_tokens;", A), [], "push tokens are for the server only");
  });

  await t.test("deleting a chat deletes the replies kept for it", async function () {
    const add = function (c) { db.sql("insert into lumina_replies (id, user_id, model, conversation_id) values (gen_random_uuid(), '" + A + "', 'm', '" + c + "');"); };
    add("gone"); add("kept");
    db.sql("insert into lumina_conversations (user_id, id, data, updated_at) values ('" + A + "', 'gone', '{}', 1);", A);
    assert.deepEqual(db.sql("select count(*) from lumina_replies;"), ["2"]);
    db.sql("update lumina_conversations set deleted = true, data = null, updated_at = 2 where id = 'gone';", A);
    assert.deepEqual(db.sql("select conversation_id from lumina_replies;"), ["kept"]);
  });

  await t.test("deleting the account deletes its replies", async function () {
    const C = "33333333-3333-3333-3333-333333333333";
    db.sql("insert into auth.users values ('" + C + "'); insert into lumina_replies (id, user_id, model) values (gen_random_uuid(), '" + C + "', 'm'); delete from auth.users where id = '" + C + "';");
    assert.deepEqual(db.sql("select count(*) from lumina_replies;"), ["0"]);
  });
});

test("what the lock screen shows", function () {
  load();
  const r = require("../server/replies");
  assert.equal(r._plain("**Hi** [[todo: buy milk]] see [the page](https://x.y) `now`\n```js\ncode\n```", 100), "Hi see the page now [code]");
  /* a file Lumina Bot made is only its name, finished or not */
  assert.equal(r._plain("Here you go.\n[[file: ตารางสอบ.pdf]]\n# บทที่ 1\n```x```\n[[/file]]\n[[todo: print it]]", 100), "Here you go. ตารางสอบ.pdf");
  assert.equal(r._plain("Here.\n[[file: a.pdf]]\n# Half", 100), "Here. a.pdf");
  assert.equal(r._cleanReply({ id: "nope" }), null);
  assert.equal(r._cleanReply({ id: "A1111111-1111-1111-1111-111111111111", app: "zzz", source: "x" }).app, "chat");
});

test("Apple push: payload, an ES256 token Apple can check, and one topic per app", async function () {
  load();
  const apns = require("../server/apns");
  assert.ok(!apns.enabled(), "off without keys");
  const p = apns._payload({ title: "Lumi", body: "x".repeat(400), tag: "reply-1", data: { reply: "1" } });
  assert.equal(p.aps.alert.title, "Lumi");
  assert.ok(p.aps.alert.body.length <= 240);
  assert.deepEqual(p.lumina, { reply: "1" });
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const [h, b, sig] = apns._providerToken({ key: pem, keyId: "ABC123DEFG", teamId: "TEAM123456" }, 1700000000000).split(".");
  assert.deepEqual(JSON.parse(Buffer.from(b, "base64url")), { iss: "TEAM123456", iat: 1700000000 });
  assert.ok(crypto.verify("sha256", Buffer.from(h + "." + b), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
  assert.ok(apns.gone({ status: 410 }) && apns.gone({ status: 400, reason: "BadDeviceToken" }) && !apns.gone({ status: 429 }));

  /* a stand-in for Apple's HTTP/2 server */
  const http2 = require("node:http2");
  const got = [];
  const apple = http2.createServer();
  apple.on("stream", function (st, hd) { got.push(hd); st.respond({ ":status": 200 }); st.end(); });
  await new Promise(function (r) { apple.listen(0, "127.0.0.1", r); });
  const real = http2.connect;
  http2.connect = function () { return real("http://127.0.0.1:" + apple.address().port); };
  const keep = Object.assign({}, process.env);
  Object.assign(process.env, { APNS_KEY: pem.replace(/\n/g, "\\n"), APNS_KEY_ID: "ABC123DEFG", APNS_TEAM_ID: "TEAM123456", APNS_TOPIC: "app.bot", APNS_TOPIC_CHAT: "app.chat" });
  try {
    const out = await apns.sendAll([{ token: "aa", app: "chat" }, { token: "bb", app: "bot" }], { title: "T", body: "B", tag: "reply-1" });
    assert.deepEqual(out.map(function (r) { return r.status; }), [200, 200]);
    assert.deepEqual(got.map(function (x) { return x["apns-topic"]; }).sort(), ["app.bot", "app.chat"]);
    assert.equal(got[0]["apns-collapse-id"], "reply-1");
    delete process.env.APNS_TOPIC_CHAT;
    assert.equal((await apns.sendAll([{ token: "aa", app: "chat" }], { title: "T" })).length, 0, "an app without a topic gets none");
  } finally {
    http2.connect = real;
    ["APNS_KEY", "APNS_KEY_ID", "APNS_TEAM_ID", "APNS_TOPIC", "APNS_TOPIC_CHAT"].forEach(function (k) { if (keep[k] === undefined) delete process.env[k]; });
    apple.close();
  }
});
