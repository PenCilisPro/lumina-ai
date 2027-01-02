#!/usr/bin/env node
/* Closes Lumina and cuts its connection for real, in Chrome and in the
   desktop app, and checks that nothing is lost. Run by
   .github/workflows/offline-check.yml:

     node tools/offline-check.js web|desktop <out-dir>
     node tools/offline-check.js ios <out-dir> <Lumina.app>     (on a Mac: .github/workflows/ios-replies.yml)

   One local server stands in for everything: this repo's pages and its
   /api/chat (server/replies.js), a throwaway Postgres with the real
   migrations behind a small stand-in for Supabase's HTTP side, and a model
   that writes one word at a time. Nobody signs in to anything real.
   Exits non-zero if a check fails; results.json lists them.            */
"use strict";
process.env.LUMINA_REPLY_BEAT_MS = "250";
process.env.LUMINA_REPLY_NOTIFY_MS = "1500";
process.env.LUMINA_UPSTREAM_SILENCE_MS = "6000";

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { load, json, SUPA_URL } = require("../test/helpers");
const pg = require("../test/pg");

const ROOT = path.resolve(__dirname, "..");
const MODE = process.argv[2] || "web";
const { chromium, _electron } = MODE === "ios" ? {} : require("playwright-core");
const OUT = path.resolve(process.argv[3] || "shots");
const UID = "11111111-1111-1111-1111-111111111111";
const TOKEN = "tok-pro-a";
/* the iPhone app reads the account's id out of its token */
const IOS_TOKEN = "e30." + Buffer.from(JSON.stringify({ sub: UID })).toString("base64url") + ".x";
const known = (h) => h === "Bearer " + TOKEN || h === "Bearer " + IOS_TOKEN;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
const results = [];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms) {
  const end = Date.now() + (ms || 20000);
  for (;;) {
    let v = null;
    try { v = await fn(); } catch (e) { v = null; }
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting for " + what);
    await wait(100);
  }
}
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail === undefined ? "" : detail });
  console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === undefined ? "" : "  " + JSON.stringify(detail).slice(0, 600)));
}

/* ---------------- the stand-in server ---------------- */

const WORDS = "One two three four five six seven eight nine ten eleven twelve.".split(" ");
const FULL = WORDS.join(" ");

async function backend() {
  const cleanup = [];
  const db = pg.start({ after: (fn) => cleanup.push(fn) },
    ["20261201000000_lumina_usage.sql", "20261202010000_lumina_conversations.sql", "20261222000000_lumina_replies.sql"], [UID]);
  const env = load({ SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test" });
  const base = globalThis.fetch;
  const state = { calls: [], told: [], wordMs: 250, stopped: 0, waits: 0, silent: [], firstMs: 0, words: WORDS };

  env.mock.nvidia = function (payload, n, init) {
    /* "answer, ask or make a checklist?" (server/jobs.js): here it's always an answer */
    if (/^You don't answer the user/.test(String((payload.messages[0] || {}).content))) return new Response(JSON.stringify({ choices: [{ message: { content: "ANSWER" } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    state.calls.push(payload);
    /* takes the message and never says a word */
    if (state.silent.indexOf(payload.model) >= 0) return new Promise(function (_, no) { init.signal.addEventListener("abort", function () { no(init.signal.reason); }); });
    const enc = new TextEncoder();
    let i = 0, off = false;
    const words = state.words;
    return new Response(new ReadableStream({
      pull: async function (c) {
        if (i >= words.length) { c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); return; }
        await wait(i ? state.wordMs : state.firstMs || state.wordMs);
        if (off) return;
        c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ index: 0, delta: { content: (i ? " " : "") + words[i++] } }] }) + "\n\n"));
      },
      cancel: function () { off = true; state.stopped++; }
    }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };

  /* what the server asks Supabase */
  globalThis.fetch = async function (input, init) {
    const url = new URL(String(input));
    if (url.origin !== SUPA_URL) return base(input, init);
    init = init || {};
    const h = new Headers(init.headers || {});
    const service = h.get("apikey") === "sb_secret_test";
    if (url.pathname === "/auth/v1/user") {
      return known(h.get("authorization")) ? json(200, { id: UID, email: "x@example.com", app_metadata: { plan: "pro" } }) : json(401, {});
    }
    const rpc = /^\/rest\/v1\/rpc\/(lumina_repl.+)$/.exec(url.pathname);
    if (rpc) { const r = await db.rpc(rpc[1], JSON.parse(init.body || "{}"), service ? "service" : UID); return json(r.status, r.body); }
    if (/^\/rest\/v1\/(rpc\/)?lumina_/.test(url.pathname)) return json(404, { code: "PGRST205", message: "not here" });
    return base(input, init);
  };
  require("../server/tasks").notify = async function (user, m) { state.told.push(m); };
  const chat = env.handler("chat.js");

  /* what the page asks Supabase: PostgREST for the two tables it uses */
  async function supabase(req, res, url) {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Content-Type": "application/json" };
    const send = (status, body) => { res.writeHead(status, cors); res.end(body === undefined ? "" : JSON.stringify(body)); };
    if (req.method === "OPTIONS") return send(204);
    const p = url.pathname.replace("/supa", "");
    let body = "";
    for await (const d of req) body += d;
    if (p === "/auth/v1/user") return send(200, user());
    if (!known(req.headers.authorization)) return send(401, { message: "JWT expired" });
    const rpc = /^\/rest\/v1\/rpc\/(lumina_repl.+)$/.exec(p);
    if (rpc) { const r = await db.rpc(rpc[1], JSON.parse(body || "{}"), UID); return send(r.status, r.body); }
    if (p === "/rest/v1/lumina_replies") {
      const ids = /^in\.\((.*)\)$/.exec(url.searchParams.get("id"))[1].split(",").map((x) => "'" + x + "'").join(",");
      return send(200, JSON.parse(db.sql("select coalesce(json_agg(r), '[]') from (select " + url.searchParams.get("select") + " from lumina_replies where id in (" + ids + ")) r;", UID).join("\n")));
    }
    if (p === "/rest/v1/lumina_conversations" && req.method === "GET") {
      const at = /^(gte?)\.(.+)$/.exec(url.searchParams.get("synced_at") || "");
      return send(200, JSON.parse(db.sql("select coalesce(json_agg(r), '[]') from (select id,data,updated_at,deleted,synced_at from lumina_conversations where user_id = '" + UID + "'" +
        (at ? " and synced_at " + (at[1] === "gt" ? ">" : ">=") + " '" + at[2] + "'" : "") + " order by synced_at limit 200) r;", UID).join("\n")));
    }
    if (p === "/rest/v1/lumina_conversations" && req.method === "POST") {
      const lit = "'" + body.replace(/'/g, "''") + "'";
      db.sql("insert into lumina_conversations (user_id,id,data,updated_at,deleted) select user_id,id,data,updated_at,deleted from json_populate_recordset(null::lumina_conversations, " + lit + "::json)" +
        " on conflict (user_id,id) do update set data = excluded.data, updated_at = excluded.updated_at, deleted = excluded.deleted;", UID);
      return send(201);
    }
    return send(404, { code: "PGRST205", message: "not here" });
  }

  const sockets = new Set();
  const server = http.createServer(async function (req, res) {
    const url = new URL(req.url, "http://x");
    try {
      if (url.pathname.startsWith("/supa/")) return await supabase(req, res, url);
      if (url.pathname === "/api/chat") { if (url.searchParams.get("wait")) state.waits++; return chat(req, res); }
      if (url.pathname.startsWith("/api/")) { res.writeHead(404, { "Content-Type": "application/json" }); return res.end('{"error":{"message":"not here"}}'); }
      let rel = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
      let data = fs.readFileSync(file);
      if (rel === "/js/supabase-config.js") data = Buffer.from(config(String(data), server.address().port));
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      res.end(data);
    } catch (e) { if (!res.headersSent) res.writeHead(e.code === "ENOENT" ? 404 : 500); res.end(String(e.code || e.message)); }
  });
  server.on("connection", function (s) { sockets.add(s); s.on("close", function () { sockets.delete(s); }); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return Object.assign(state, {
    db: db, port: port, url: "http://127.0.0.1:" + port,
    /* pull the plug: every open connection drops, and with `down` nothing new gets in */
    cut: function (down) { if (down) server.close(); sockets.forEach((s) => s.destroy()); },
    back: function () { return new Promise((r) => server.listen(port, "127.0.0.1", r)); },
    rows: function () { return JSON.parse(db.sql("select coalesce(json_agg(r order by created_at), '[]') from lumina_replies r;").join("\n")); },
    reset: function () { db.sql("delete from lumina_replies; delete from lumina_usage; delete from lumina_conversations;"); state.calls.length = 0; state.told.length = 0; state.stopped = 0; state.waits = 0; state.wordMs = 250; state.firstMs = 0; state.silent = []; state.words = WORDS; env.shared.clearOverloaded(); },
    close: function () { sockets.forEach((s) => s.destroy()); server.close(); cleanup.forEach((f) => f()); }
  });
}

function user() { return { id: UID, aud: "authenticated", role: "authenticated", email: "x@example.com", app_metadata: { plan: "pro" }, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" }; }
function config(src, port) { return src.replace(/url:\s*"https[^"]*"/, 'url: "http://127.0.0.1:' + port + '/supa"').replace(/anonKey:\s*"[^"]*"/, 'anonKey: "anon-test-key"'); }
function signIn(o) {
  if (localStorage.getItem("sb-127-auth-token")) return;
  localStorage.setItem("sb-127-auth-token", JSON.stringify({
    access_token: o.token, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 36000, user: o.user
  }));
}

/* ---------------- what a person does and sees ---------------- */

async function type(page, text) {
  await page.fill("#composer-input", text);
  await page.click("#composer-send");
}
const answers = (page) => page.$$eval("#messages .msg-assistant .msg-content", (els) => els.map((e) => e.textContent.trim()));
const last = async (page) => (await answers(page)).pop() || "";
const said = (page, re, what, ms) => until(async () => re.test(await last(page)), what, ms);
const FULL_RE = new RegExp(FULL.replace(".", "\\."));
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + ".png") }).catch(() => {});
const chats = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("lumina.conversations.v1") || "[]"));

async function scenario(name, fn) {
  if (process.env.ONLY && process.env.ONLY !== name) return;   /* ONLY="Lumina Bot": just that one */
  await wait(1500);   /* a closed page saves its chats on the way out: that has to land before the next one starts clean */
  try { await fn(); } catch (e) { check(name, false, String(e && e.stack || e)); }
}

/* ---------------- Chrome ---------------- */

async function web(b) {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  const errors = [];
  const device = async function () {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 780 }, colorScheme: "dark" });
    await ctx.addInitScript(signIn, { token: TOKEN, user: user() });
    ctx.open = async function (at, ready) {
      const page = await ctx.newPage();
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(b.url + (at || "/index.html"));
      await page.waitForSelector(ready || "#composer-input");
      await wait(600);
      return page;
    };
    return ctx;
  };

  await scenario("a normal reply", async function () {
    b.reset(); b.wordMs = 40;
    const ctx = await device(); const page = await ctx.open();
    await type(page, "count for me");
    await said(page, FULL_RE, "the reply");
    await until(() => b.rows()[0].seen_at, "the reply to be marked seen");
    await wait(2500);
    const c = (await chats(page))[0];
    check("a normal reply: shown, saved, no mark left, no notification", c.messages.length === 2 && !c.messages[1].pending && b.told.length === 0 && b.calls.length === 1, { c: c.messages[1], told: b.told });
    await ctx.close();
  });

  await scenario("tab closed mid-reply", async function () {
    b.reset();
    const ctx = await device(); let page = await ctx.open();
    await type(page, "count for me");
    await said(page, /two/, "two words");
    await page.close();
    await until(() => b.rows()[0].status === "done", "the server to finish");
    await until(() => b.told.length === 1, "a notification");
    check("tab closed mid-reply: the server finished it and sent one notification", b.rows()[0].content === FULL && b.told[0].body === FULL, b.told);
    const link = b.told[0].url;
    page = await ctx.open(link);
    await said(page, FULL_RE, "the finished reply");
    const list = await answers(page);
    check("tab closed mid-reply: the notification's link opens the chat with the whole reply, once", list.length === 1 && b.calls.length === 1, list);
    await shot(page, "web-1-closed-and-back");
    await ctx.close();
  });

  await scenario("connection lost mid-reply", async function () {
    b.reset();
    const ctx = await device(); const page = await ctx.open();
    await type(page, "count for me");
    await said(page, /two/, "two words");
    await ctx.setOffline(true); b.cut();
    await said(page, /still writing this/, "the note that it goes on");
    await shot(page, "web-2-connection-lost");
    await until(() => b.rows()[0].status === "done", "the server to finish");
    await ctx.setOffline(false);
    await said(page, FULL_RE, "the whole reply");
    check("connection lost mid-reply: the rest appears when it's back, with one model call", b.calls.length === 1 && !/still writing/.test(await last(page)), await last(page));
    await ctx.close();
  });

  await scenario("offline", async function () {
    b.reset(); b.wordMs = 40;
    const ctx = await device(); let page = await ctx.open();
    await type(page, "an old chat");
    await said(page, FULL_RE, "the reply");
    await page.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(() => false));
    await page.reload(); await wait(1500);
    await ctx.setOffline(true); b.cut();
    await page.close();
    page = await ctx.newPage();
    await page.goto(b.url + "/index.html");
    await page.waitForSelector(".conv-item");
    await page.click(".conv-item .conv-title");
    check("offline: Lumina opens and old chats can be read", FULL_RE.test(await last(page)), await last(page));
    await type(page, "first question");
    await said(page, /sends by itself/, "the waiting note");
    await type(page, "second question");
    await until(async () => (await page.$$("#messages .msg-user")).length === 3, "both questions");
    await said(page, /sends by itself/, "the waiting note again");
    const waiting = (await page.$$(".msg-queued")).length;
    await shot(page, "web-3-offline-queued");
    check("offline: messages wait, one note for both", waiting === 1 && b.calls.length === 1, waiting);
    await page.close();                                      /* closed while waiting */
    await ctx.setOffline(false);
    page = await ctx.open();
    await page.click(".conv-item .conv-title");
    await said(page, FULL_RE, "the reply");
    await until(async () => (await page.$$(".msg-queued")).length === 0, "nothing waiting");
    const sent = b.calls[1].messages.filter((m) => m.role === "user").map((m) => m.content);
    check("offline, then closed: sent once on the next start, both questions in it", b.calls.length === 2 && sent[sent.length - 1] === "first question\n\nsecond question", { n: b.calls.length, sent: sent });
    await ctx.close();
  });

  await scenario("don't send", async function () {
    b.reset();
    const ctx = await device(); const page = await ctx.open();
    await ctx.setOffline(true);
    await type(page, "never mind");
    await page.click("[data-action='cancel-queued']");
    await ctx.setOffline(false);
    await wait(2500);
    check("a waiting message can be called off", b.calls.length === 0 && (await page.$$("#messages .msg-user")).length === 1, b.calls.length);
    await ctx.close();
  });

  await scenario("two chats", async function () {
    b.reset();
    const ctx = await device(); const page = await ctx.open();
    await type(page, "first chat");
    await said(page, /two/, "two words");
    await page.evaluate(() => LM.chat.newChat());
    check("another chat: the composer is free while the first reply goes on", !(await page.evaluate(() => LM.chat.generating)) && (await page.$$(".conv-live")).length === 1);
    await type(page, "second chat");
    await said(page, /two/, "two words in the second");
    await shot(page, "web-4-two-chats");
    await until(async () => (await page.$$(".conv-new")).length === 1, "the new-reply dot");
    await said(page, FULL_RE, "the second reply");
    const all = await chats(page);
    check("two chats: both replies are whole", all.length === 2 && all.every((c) => c.messages[1].content === FULL && !c.messages[1].pending), all.map((c) => c.messages[1].content));
    await ctx.close();
  });

  await scenario("stop", async function () {
    b.reset();
    const ctx = await device(); const page = await ctx.open();
    await type(page, "count for me");
    await said(page, /two/, "two words");
    await page.click("#messages [data-action='stop']");
    await until(() => b.rows()[0].status === "stopped", "the server to stop");
    await until(() => b.stopped === 1, "the model to be cut off");
    check("Stop: ends on the server too, and keeps what was written", /Generation stopped/.test(await last(page)) && /two/.test(await last(page)) && b.rows()[0].content !== FULL, await last(page));
    await ctx.close();
  });

  /* the main chat takes message after message, like a chat with a friend */
  await scenario("several in a row", async function () {
    b.reset(); b.wordMs = 250;
    const ctx = await device(); const page = await ctx.open();
    const asked = () => b.calls.map((c) => c.messages.filter((m) => m.role === "user").map((m) => m.content));
    const mine = () => page.$$eval("#messages .msg-user .user-text", (els) => els.map((e) => e.textContent));
    await type(page, "first thought");
    await type(page, "second thought");
    await said(page, FULL_RE, "the one reply");
    check("in a row: two quick messages get one reply", b.calls.length === 1 && asked()[0].slice(-1)[0] === "first thought\n\nsecond thought", asked());
    await type(page, "count for me");
    await until(() => b.calls.length === 2, "the second reply to start");
    await wait(900);
    await type(page, "and one more");
    await until(async () => b.calls.length === 3 && FULL_RE.test(await last(page)) && !(await page.evaluate(() => LM.chat.generating)), "the reply to what was sent meanwhile", 60000);
    check("in a row: what you send while it writes is answered next, and nothing is stopped", asked()[2].slice(-1)[0] === "and one more" && b.stopped === 0 && (await mine()).join("|") === "first thought|second thought|count for me|and one more", [asked(), await mine()]);
    b.reset();
    await page.evaluate(() => LM.chat.newChat());
    await type(page, "sent just before closing");
    await page.reload();
    await until(() => b.calls.length === 1, "the reply to start after reopening");
    check("in a row: closed before the reply started, it goes out on the next start", asked()[0].slice(-1)[0] === "sent just before closing", asked());
    await ctx.close();
  });

  await scenario("two devices", async function () {
    b.reset(); b.wordMs = 700;
    const one = await device(); const p1 = await one.open();
    await type(p1, "count for me");
    await said(p1, /two/, "two words");
    await wait(2500);                                         /* saved to the account */
    const two = await device(); const p2 = await two.open();
    await p2.waitForSelector(".conv-item");
    await p2.click(".conv-item .conv-title");
    await said(p2, /two/, "the reply in progress on the second device");
    await p1.close();
    await said(p2, FULL_RE, "the whole reply on the second device", 30000);
    await until(() => (JSON.parse(db1(b))[0] || {}).pending === undefined, "the account's copy to be settled");
    const p3 = await one.open();
    await p3.click(".conv-item .conv-title");
    await said(p3, FULL_RE, "the whole reply back on the first");
    check("two devices: both end up with the same reply, one model call", b.calls.length === 1 && (await answers(p3)).length === 1, b.calls.length);
    await one.close(); await two.close();
  });

  await scenario("expired sign-in offline", async function () {
    b.reset(); b.wordMs = 40;
    const ctx = await device(); let page = await ctx.open();
    await type(page, "an old chat");
    await said(page, FULL_RE, "the reply");
    await page.reload(); await wait(1500);
    await ctx.setOffline(true); b.cut();                      /* first, or the open page renews it online */
    await page.evaluate(() => { const k = "sb-127-auth-token"; const s = JSON.parse(localStorage.getItem(k)); s.expires_at = 1000; localStorage.setItem(k, JSON.stringify(s)); });
    await page.close();
    page = await ctx.newPage();
    await page.goto(b.url + "/index.html");
    await wait(40000);                                        /* supabase-js keeps trying to renew for 30 s */
    const there = { url: page.url(), chats: await page.$$eval(".conv-item", (e) => e.map((x) => x.textContent.trim())), kept: await page.evaluate(() => Object.keys(localStorage)) };
    check("offline with an expired sign-in: still in the app, not on the landing page", /index\.html/.test(there.url) && there.chats.length === 1 && /old chat/.test(there.chats[0]), there);
    await ctx.close();
  });

  await scenario("Lumina Bot", async function () {
    b.reset();
    const ctx = await device();
    await ctx.addInitScript(() => localStorage.setItem("lumina_bot_met_lumi", "1"));   /* no hello sheet over the chat */
    const open = () => ctx.open("/index.html?view=bot", "#bot-input");
    let page = await open();
    const say = async (text) => { await page.fill("#bot-input", text); await page.click("#bot-send"); };
    const botLast = () => page.$$eval("#bot-thread .bm-them .bm-text", (e) => e.map((x) => x.textContent.trim()).pop() || "");
    const theirs = () => page.$$eval("#bot-thread .bm-them .bm-text", (e) => e.length);   /* answered: one still typing has no text */
    const waits = () => page.$$eval("#bot-thread .bm-me .bm-small", (e) => e.filter((x) => /sends by itself/.test(x.textContent)).length);
    const done = () => page.evaluate(() => JSON.parse(localStorage.getItem("lumina_bots_v1")).bots.every((x) => x.messages.every((m) => !m.pending && !m.held && !m.streaming)));
    await say("count for me");
    await until(() => (b.rows()[0] || {}).status === "running", "the server to start writing");
    await page.close();
    await until(() => b.rows()[0].status === "done", "the server to finish");
    page = await open();
    await until(async () => FULL_RE.test(await botLast()), "the bot's whole reply");
    check("Lumina Bot closed mid-reply: the whole reply is there, once", b.calls.length === 1 && b.rows()[0].app === "bot" && (await theirs()) === 1 && (await done()), b.rows()[0].app);

    await ctx.setOffline(true); b.cut();
    await say("again");
    await until(async () => (await waits()) === 1, "the waiting note");
    await say("and this");
    await until(async () => (await waits()) === 2, "the second waiting note");
    check("Lumina Bot offline: nothing was sent or answered yet", b.calls.length === 1 && (await theirs()) === 1, b.calls.length);
    await shot(page, "bot-offline");
    await page.close();
    await ctx.setOffline(false);
    page = await open();
    await until(async () => (await theirs()) === 2 && FULL_RE.test(await botLast()), "the reply once back online");
    check("Lumina Bot offline, then closed: one reply answers both messages", b.calls.length === 2 && (await waits()) === 0 && (await done()), b.calls.length);

    await say("one more");
    await until(() => b.rows().filter((r) => r.status === "running").length === 1, "the third reply to start");
    b.cut();
    await until(async () => (await theirs()) === 3 && FULL_RE.test(await botLast()) && (await done()), "the reply after the connection dropped");
    check("Lumina Bot loses the connection mid-reply: the reply still arrives whole", b.calls.length === 3, b.calls.length);

    /* dropped before the first word: the server has the message, the page can't know */
    b.firstMs = 2000;   /* under hedgeMs (2.5 s): after that a second model is asked too, on purpose */
    await say("are you still there");
    await until(() => b.rows().filter((r) => r.status === "running").length === 1, "the next reply to start");
    b.cut();
    await until(async () => (await theirs()) === 4 && FULL_RE.test(await botLast()) && (await done()), "the reply after dropping early", 40000);
    check("Lumina Bot loses the connection before the first word: still one model call", b.calls.length === 4 && b.rows().length === 4, { calls: b.calls.length, rows: b.rows().length });
    b.firstMs = 0;

    const flash = require("../server/shared").MODELS["lumina-flash"];
    b.silent = [flash.id];
    await say("hello?");
    await until(async () => (await theirs()) === 5 && FULL_RE.test(await botLast()) && (await done()), "the backup's reply");
    const who = b.calls.slice(-2).map((c) => c.model);
    check("Lumina Bot, the AI says nothing: the backup answers", who[0] === flash.id && who[1] === flash.fallbackId, who);
    b.silent = [flash.id, flash.fallbackId];
    await say("anyone?");
    await page.waitForSelector("#bot-thread .bm-error [data-retry]", { timeout: 20000 });
    check("Lumina Bot, no AI answers: the typing ends with a message and Try again", (await done()) && (await page.$$("#bot-thread .bm-dots")).length === 0);
    await shot(page, "bot-no-answer");
    b.silent = [];
    await page.click("#bot-thread .bm-error [data-retry]");
    await until(async () => FULL_RE.test(await botLast()) && (await done()) && !(await page.$("#bot-thread .bm-error")), "the reply after Try again", 30000);
    check("Lumina Bot: Try again works once the AI is back", true);

    await say("stop this one");
    await until(() => b.rows().filter((r) => r.status === "running").length === 1, "the fourth reply to start");
    await page.click("#bot-more");
    await page.click('.bmenu-item:has-text("Stop response")');
    await until(() => b.rows().filter((r) => r.status === "stopped").length === 1, "the server to stop");
    check("Lumina Bot: Stop in the menu also stops the server", await done(), b.rows().map((r) => r.status));
    await ctx.close();
  });

  /* texting Lumina Bot from a phone the way you text a friend */
  await scenario("Lumina Bot, several in a row", async function () {
    b.reset(); b.wordMs = 250;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await ctx.addInitScript(signIn, { token: TOKEN, user: user() });
    await ctx.addInitScript(() => localStorage.setItem("lumina_bot_met_lumi", "1"));
    const open = async () => {
      const p = await ctx.newPage();
      p.on("pageerror", (e) => errors.push(String(e)));
      await p.goto(b.url + "/index.html?view=bot&ui=phone");
      await p.waitForSelector("#bot-input", { state: "attached" });
      await wait(600);
      if (!(await p.isVisible("#bot-input"))) await p.tap('.bot-item[data-id="lumi"]');
      await p.waitForSelector("#bot-input");
      return p;
    };
    let page = await open();
    const typed = () => page.evaluate(() => document.activeElement === document.getElementById("bot-input"));
    const say = async (text) => { await page.type("#bot-input", text); await page.tap("#bot-send"); };
    const rowsNow = () => page.$$eval("#bot-thread .bm", (l) => l.map((x) => (x.classList.contains("bm-me") ? "me: " : "them: ") + ((x.querySelector(".bm-text") || {}).textContent || "").trim()));
    const mine = async () => (await rowsNow()).filter((x) => /^me/.test(x)).map((x) => x.slice(4));
    const quiet = () => until(async () => !(await page.$("#bot-composer-area.generating")) && !(await page.$("#bot-thread .bm-dots")), "the replies to end", 40000);
    const asked = (i) => { const m = b.calls[i].messages[b.calls[i].messages.length - 1]; return typeof m.content === "string" ? m.content : JSON.stringify(m.content); };
    const looks = async (name) => {
      for (const th of [["light", "light"], ["lumina-dark", "dark"]]) {
        await page.evaluate((t) => { LM.storage.updateSection("appearance", { theme: t }); LM.themes.apply(); }, th[0]);
        await wait(150); await shot(page, name + "-" + th[1]);
      }
    };

    await page.tap("#bot-input");
    await say("hey");
    await say("quick one");
    await say("pizza or ramen");
    check("in a row: all three show at once, as their own bubbles, before any answer", (await rowsNow()).join("|") === "me: hey|me: quick one|me: pizza or ramen" && b.calls.length === 0, await rowsNow());
    check("in a row: the box keeps the focus, so the keyboard stays up", await typed());
    await until(() => (b.rows()[0] || {}).status === "running", "the reply to start");
    /* the empty box, tapped where the button is */
    const at = await page.$eval("#bot-send", (x) => { const r = x.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    for (let i = 0; i < 3; i++) await page.touchscreen.tap(at.x, at.y);
    check("in a row: tapping Send on an empty box does nothing, and keeps the keyboard", (await typed()) && b.rows()[0].status === "running" && (await page.$eval("#bot-send", (x) => x.getAttribute("aria-label"))) === "Send message");
    await looks("bot-row-1-writing");
    await say("also");
    await say("is it going to rain?");
    let t = await rowsNow();
    check("in a row: two more show at once while it writes, with one note", t.slice(-2).join("|") === "me: also|me: is it going to rain?" && (await page.$$("#bot-thread .bm-me .bm-small")).length === 1 && b.rows()[0].status === "running", t);
    await looks("bot-row-2-waiting");
    await quiet();
    t = await rowsNow();
    check("in a row: five messages, two replies, in order", b.calls.length === 2 && t.map((x) => x.split(":")[0]).join() === "me,me,me,them,me,me,them" && t[3] === "them: " + FULL && t[6] === "them: " + FULL, t);
    check("in a row: each reply was asked about all of its messages", /hey\n\nquick one\n\npizza or ramen$/.test(asked(0)) && /also\n\nis it going to rain\?$/.test(asked(1)) && /one after another/.test(b.calls[0].messages[0].content) && /while you were still writing/.test(b.calls[1].messages[0].content), [asked(0), asked(1)]);
    check("in a row: the note is gone", (await page.$$("#bot-thread .bm-small")).length === 0);
    await looks("bot-row-3-answered");

    /* a slow typist: the answer waits for the second message */
    b.reset(); b.wordMs = 60;
    await say("so");
    await page.type("#bot-input", "what do you think about it", { delay: 130 });
    check("in a row: no answer while you're still typing the next one", b.calls.length === 0, b.calls.length);
    await page.tap("#bot-send");
    await quiet();
    check("in a row: then one answer for both", b.calls.length === 1 && /so\n\nwhat do you think about it$/.test(asked(0)), b.calls.length);

    /* sent in the same moment the reply lands */
    b.reset();
    await say("tell me");
    await page.waitForSelector("#bot-thread .bm-dots");
    await page.evaluate(() => new Promise((done) => {
      const seen = new MutationObserver(() => {
        if (document.querySelector("#bot-thread .bm-dots")) return;
        seen.disconnect();
        const i = document.getElementById("bot-input");
        i.value = "just in time"; i.dispatchEvent(new Event("input")); document.getElementById("bot-send").click(); done();
      });
      seen.observe(document.getElementById("bot-thread"), { childList: true, subtree: true });
    }));
    await until(() => b.calls.length === 2, "the second answer"); await quiet();
    check("in a row: a message sent just as a reply lands is answered", /just in time$/.test(asked(1)) && (await rowsNow()).slice(-2)[1] === "them: " + FULL, await rowsNow());

    /* a file, then words right after it, both while a reply is being written */
    b.reset(); b.wordMs = 200;
    await say("one sec");
    await until(() => (b.rows()[0] || {}).status === "running", "the reply to start");
    await page.setInputFiles("#bot-attach input[type=file]:not([capture])", { name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("eggs and rice") });
    await page.waitForFunction(() => !document.getElementById("bot-send").disabled);
    await page.evaluate(() => {
      const i = document.getElementById("bot-input"), go = (x) => { i.value = x; i.dispatchEvent(new Event("input")); document.getElementById("bot-send").click(); };
      go("my list"); go("what's missing?");
    });
    await until(() => b.calls.length === 2, "the second answer"); await quiet();
    check("in a row: a file can go while it writes, in order, once", /eggs and rice/.test(asked(1)) && asked(1).indexOf("eggs and rice") < asked(1).indexOf("what's missing?") && (asked(1).match(/eggs and rice/g) || []).length === 1 && (await mine()).slice(-2).join("|") === "my list|what's missing?", [asked(1), await mine()]);

    /* Stop is in the menu; what you sent meanwhile is still answered */
    b.reset(); b.wordMs = 400;
    await say("a long story please");
    await until(() => (b.rows()[0] || {}).status === "running", "the reply to start");
    await say("make it short actually");
    await page.tap("#bot-more"); await wait(250);
    await looks("bot-row-4-stop");
    b.wordMs = 60;
    await page.tap('.bmenu-item:has-text("Stop response")');
    await until(() => b.rows().some((r) => r.status === "stopped"), "the server to stop");
    await until(() => b.calls.length === 2, "the next answer"); await quiet();
    check("in a row: after a stop, what you sent meanwhile is answered", /make it short actually$/.test(asked(1)) && (await rowsNow()).pop() === "them: " + FULL, await rowsNow());
    await page.tap("#bot-more"); await wait(200);
    check("in a row: the menu has no Stop when nothing is being written", !(await page.$('.bmenu-item:has-text("Stop response")')));
    await page.keyboard.press("Escape"); await page.evaluate(() => LM.botUI.closeMenu());

    /* closed right after Send, then closed again with a message waiting */
    b.reset();
    await say("bye for now");
    await page.close();
    page = await open();
    await until(async () => b.calls.length >= 1 && (await rowsNow()).pop() === "them: " + FULL, "the answer after coming back", 40000); await quiet();
    check("in a row: closed right after sending, it's answered once", b.calls.length === 1 && /bye for now$/.test(asked(0)), b.calls.length);
    b.reset(); b.wordMs = 250;
    await say("first thing");
    await until(() => (b.rows()[0] || {}).status === "running", "the reply to start");
    await say("second thing");
    await page.close();
    page = await open();
    await until(async () => b.calls.length === 2 && (await rowsNow()).slice(-4).join("|") === "me: first thing|them: " + FULL + "|me: second thing|them: " + FULL, "both answers", 40000); await quiet();
    check("in a row: closed mid-reply, the message that waited is answered too", b.calls.length === 2 && /second thing$/.test(asked(1)), await rowsNow());

    /* written without a connection, then more once it's back */
    b.reset(); b.wordMs = 60;
    await ctx.setOffline(true); b.cut();
    await say("in the tunnel");
    await say("still here");
    await ctx.setOffline(false);
    await say("ok out");
    await until(async () => (await rowsNow()).pop() === "them: " + FULL, "the answer", 40000); await quiet(); await wait(1500);
    check("in a row: offline messages and a new one are all answered, none twice", /in the tunnel/.test(asked(0)) && b.calls.length <= 2 && /ok out$/.test(asked(b.calls.length - 1)) && (await page.$$("#bot-thread .bm-small")).length === 0, b.calls.map((c, i) => asked(i)));

    /* a group: everyone reads all of it and answers once */
    b.reset();
    await page.evaluate(() => {
      const S = LM.botStore;
      S.data.groups.push({ id: "g1", name: "Crew", members: ["nova", "sage", "volt"], messages: [], createdAt: Date.now(), updatedAt: Date.now() });
      S.setActive("g1"); LM.bot.onVisible();
    });
    await say("@Nova @Sage hi");
    await say("pizza?");
    await quiet();
    t = await rowsNow();
    check("in a row, group: only the two tagged in the first message answer, once each, both messages read", b.calls.length === 2 && b.calls.every((c, i) => /hi\n\n.*pizza\?/.test(asked(i))) && t.length === 4, [t, asked(0)]);
    b.reset(); b.wordMs = 150;
    await say("and tomorrow?");
    await until(() => b.calls.length === 1, "the first of the group");
    await say("or sunday");
    await until(() => b.calls.length >= 4, "the round and the rest", 40000); await quiet();
    const said2 = b.calls.map((c) => /^You are (\w+)/.exec(c.messages[0].content)[1]);
    t = await rowsNow();
    check("in a row, group: a message sent mid-round is read by the rest and answered by whoever had already spoken", b.calls.length === 4 && said2[3] === said2[0] && b.calls.slice(1).every((c, i) => /or sunday/.test(asked(i + 1))), { who: said2, rows: t });
    await looks("bot-row-5-group");
    await ctx.close();
  });

  await scenario("phone size", async function () {
    b.reset();
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await ctx.addInitScript(signIn, { token: TOKEN, user: user() });
    const page = await ctx.newPage();
    await page.goto(b.url + "/index.html"); await wait(1000);
    await ctx.setOffline(true);
    await type(page, "What should I pack for Chiang Mai?");
    await said(page, /sends by itself/, "the waiting note");
    await page.evaluate(() => { document.getElementById("reply-notify").hidden = false; });
    await shot(page, "web-5-phone-offline");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    check("phone size: nothing runs off the screen", wide);
    await ctx.close();
  });

  check("no script errors", errors.length === 0, errors.slice(0, 5));
  await browser.close();
}

/* the last message of the only chat, as the account holds it */
function db1(b) { return JSON.stringify(JSON.parse(b.db.sql("select coalesce(json_agg(data->'messages'->-1), '[]') from lumina_conversations where not deleted;").join("\n"))); }

/* ---------------- the desktop app (Electron) ---------------- */

async function desktop(b) {
  const dir = path.join(ROOT, "desktop");
  /* the app's own copy of the site is bundled: point every file at the stand-in */
  const real = /url:\s*"(https:[^"]*)"/.exec(fs.readFileSync(path.join(ROOT, "js", "supabase-config.js"), "utf8"))[1];
  const js = path.join(dir, "web", "js");
  fs.readdirSync(js).filter((f) => f.endsWith(".js")).forEach(function (f) {
    const src = fs.readFileSync(path.join(js, f), "utf8");
    if (src.includes(real)) fs.writeFileSync(path.join(js, f), src.split(real).join(b.url + "/supa"));
  });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-desktop-"));
  const errors = [];
  let running = null;
  async function quit() {
    if (!running) return;
    const p = running.process();
    running = null;
    if (p.exitCode !== null || p.signalCode) return;
    p.kill("SIGKILL");
    await until(() => p.exitCode !== null || p.signalCode, "the app to end");
  }
  async function launch() {
    const app = await _electron.launch({
      executablePath: require(path.join(dir, "node_modules", "electron")), args: ["--no-sandbox", "--user-data-dir=" + home, dir], cwd: dir,
      env: Object.assign({}, process.env, { LUMINA_BACKEND: b.url, LUMINA_NO_UPDATES: "1", XDG_CONFIG_HOME: home })
    });
    running = app;
    const page = await app.firstWindow();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.waitForLoadState();
    if (!(await page.evaluate(() => localStorage.getItem("sb-127-auth-token")))) {
      await page.evaluate(signIn, { token: TOKEN, user: user() });
      await page.evaluate(() => { location.href = "lumina://app/index.html"; });
    }
    await page.waitForSelector("#composer-input", { timeout: 30000 });
    await wait(1200);
    /* note what would be shown: a CI machine has no notification service */
    await app.evaluate(({ Notification }) => {
      global.shown = [];
      Notification.isSupported = () => true;
      Notification.prototype.show = function () { global.shown.push({ title: this.title, body: this.body }); global.lastNote = this; };
    });
    return { app: app, page: page };
  }

  await scenario("desktop: window closed", async function () {
    b.reset();
    const { app, page } = await launch();
    await type(page, "count for me");
    await said(page, /two/, "two words");
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
    const hidden = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return !!w && !w.isVisible(); });
    check("desktop: closing the window keeps Lumina in the tray", hidden);
    const shown = await until(() => app.evaluate(() => global.shown.length ? global.shown : null), "a notification");
    check("desktop, window closed: the reply finishes and a notification says so", shown.length === 1 && shown[0].body === FULL, shown);
    await wait(2500);
    check("desktop: no second notification from the server", b.told.length === 0, b.told);
    await app.evaluate(() => { global.lastNote.emit("click"); });
    await said(page, FULL_RE, "the reply");
    const back = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
    check("desktop: a click on it opens the chat", back && FULL_RE.test(await last(page)));
  });
  await quit();

  const asked = () => b.calls.map((c) => c.messages.filter((m) => m.role === "user").map((m) => m.content));
  await scenario("desktop: quit", async function () {
    let { app, page } = await launch();
    /* Chrome writes its storage every few seconds, so after the app killed above this one may
       still have that older reply marked unfinished. The server keeps its rows here (no reset),
       so it's read again rather than asked twice, and only what's new is counted. */
    await wait(1500);
    const asks = b.calls.length, had = new Set(b.rows().map((r) => r.id));
    const mine = () => b.rows().filter((r) => !had.has(r.id));
    await page.evaluate(() => LM.chat.newChat());
    await type(page, "count for me");
    await until(() => mine().length === 1, "the reply to start");
    await said(page, /two/, "two words");
    await quit();
    await until(() => mine()[0].status === "done", "the server to finish");
    ({ app, page } = await launch());
    await page.click(".conv-item .conv-title");
    await said(page, FULL_RE, "the reply after starting again");
    check("desktop, app killed mid-reply: the whole reply is there on the next start", b.calls.length === asks + 1 && mine()[0].meta.source === "desktop", { asked: asked().slice(asks) });

    /* the network goes away while the computer still thinks it's online */
    await page.evaluate(() => LM.chat.newChat());
    b.cut(true);
    await type(page, "are you there");
    await said(page, /Waiting to send|sends by itself/, "the waiting note");
    await shot(page, "desktop-offline");
    await b.back();
    await said(page, FULL_RE, "the reply once Lumina can be reached", 60000);
    check("desktop, Lumina unreachable: the message goes out by itself later, once", b.calls.length === asks + 2, asked().slice(asks));
  });
  await quit();
  check("desktop: no script errors", errors.length === 0, errors.slice(0, 5));
}

/* ---------------- the iPhone app (Simulator) ---------------- */

async function ios(b) {
  const { execFileSync } = require("child_process");
  const app = path.resolve(process.argv[4]);
  const sim = (...a) => execFileSync("xcrun", ["simctl"].concat(a), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const devices = JSON.parse(sim("list", "devices", "available", "-j")).devices;
  const udid = Object.keys(devices).filter((k) => /iOS/.test(k)).sort().reverse()
    .flatMap((k) => devices[k]).find((d) => /^iPhone .*Pro$/.test(d.name)).udid;
  try { sim("boot", udid); } catch (e) { /* already on */ }
  sim("bootstatus", udid, "-b");
  /* plain http to this machine, for this copy only */
  const plist = path.join(app, "Info.plist");
  try { execFileSync("/usr/libexec/PlistBuddy", ["-c", "Add :NSAppTransportSecurity:NSAllowsArbitraryLoads bool true", plist]); } catch (e) { /* there already */ }
  try { execFileSync("codesign", ["--force", "--sign", "-", "--preserve-metadata=entitlements", app], { stdio: "pipe" }); } catch (e) { console.log("codesign: " + e.stderr); }
  const id = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print CFBundleIdentifier", plist], { encoding: "utf8" }).trim();
  const bot = /bot/i.test(id);
  const NAME = bot ? "Lumina Bot iPhone" : "iPhone";
  sim("install", udid, app);
  const launch = (text) => sim(...["launch", udid, id, "-LuminaBackend", b.url, "-LuminaLiveToken", IOS_TOKEN].concat(text ? ["-LuminaLiveSend", text] : []));
  const close = () => { try { sim("terminate", udid, id); } catch (e) { /* not running */ } };
  const data = sim("get_app_container", udid, id, "data").trim();
  const file = path.join(data, "Library", "Application Support", bot ? "companion-chats.json" : "conversations.v2.json");
  const saved = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return []; } };
  /* Lumina Bot keeps { companion: [messages] }, with the words in `raw`, and marks your own message as waiting */
  const messages = () => (bot ? Object.values(saved()).flat().map((m) => Object.assign({ content: m.raw }, m)) : saved().flatMap((c) => c.messages));
  const replies = () => messages().filter((m) => m.role === "assistant");
  const held = () => messages().some((m) => (bot ? m.role === "user" && m.queued && m.replyId : m.role === "assistant" && m.pending === "queued"));
  /* Lumina Bot also asks the model for its daily check-in */
  const calls = () => b.calls.filter((c) => /count for me|are you there/.test(JSON.stringify(c.messages[c.messages.length - 1])));
  const picture = (n) => { try { sim("io", udid, "screenshot", path.join(OUT, n + ".png")); } catch (e) { /* only a picture */ } };
  const fresh = async () => { close(); await wait(1500); b.reset(); fs.rmSync(file, { force: true }); fs.rmSync(path.join(path.dirname(file), "outbox.json"), { force: true }); };
  const what = () => ({ rows: b.rows().map((r) => [r.status, r.content]), calls: calls().length, held: held(), saved: replies().map((m) => [m.pending, m.content, m.error]) });
  const step = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, String(e.message) + " " + JSON.stringify(what())); picture("fail-" + results.length); } };

  await step("iPhone: closed mid-reply", async function () {
    await fresh();
    launch("count for me");
    await until(() => /two/.test((b.rows()[0] || {}).content || ""), "two words", 60000);
    close();
    await until(() => b.rows()[0].status === "done", "the server to finish");
    launch();
    await until(() => replies().some((m) => m.content === FULL && !m.pending), "the reply in the app", 40000);
    await wait(1500); picture((bot ? "bot-" : "") + "iphone-1-closed-and-back");
    check(NAME + ", app killed mid-reply: the whole reply is there on the next start, once", calls().length === 1 && replies().length === 1, what());
  });

  /* Lumina Bot writes a file inside its reply (Core/FileBlocks.swift): closed
     halfway through one, the app has to end up with the whole file */
  if (bot) await step("iPhone: closed while a file is written", async function () {
    await fresh();
    b.words = ("พร้อมปริ้นเลย\n[[file: แผน.pdf]]\n# แผนอ่านหนังสือ\nบทที่ หนึ่ง สอง สาม สี่ ห้า\n[[/file]]").split(" ");
    launch("count for me and make it a pdf");
    await until(() => /แผนอ่านหนังสือ/.test((b.rows()[0] || {}).content || ""), "half a file", 60000);
    await wait(500); picture("bot-iphone-file-1-writing");
    close();
    await until(() => b.rows()[0].status === "done", "the server to finish");
    launch();
    const file1 = () => replies().find((m) => m.made && !m.pending);
    await until(file1, "the file in the app", 40000);
    await wait(2500); picture("bot-iphone-file-2-back");
    const got = file1();
    check(NAME + ", app killed while it wrote a file: the whole file is there on the next start", calls().length === 1 && replies().length === 1 &&
      got.made.length === 1 && got.made[0].name === "แผน.pdf" && got.made[0].kind === "pdf" && (got.made[0].info || {}).words > 0 && /สาม สี่ ห้า$/.test(got.made[0].source) && got.text === "พร้อมปริ้นเลย", got);
    const room = (calls()[0] || {}).max_tokens;
    check(NAME + ", a file gets room to be finished", room === 8192, room);
    close(); await wait(1000); launch(); await wait(3000);
    check(NAME + ", closed again: the file is still there, once", replies().length === 1 && !!file1() && calls().length === 1, what());
  });

  await step("iPhone: no connection", async function () {
    await fresh();
    b.cut(true);
    launch("are you there");
    await until(() => held(), "the message to wait", 60000);
    await wait(1000); picture((bot ? "bot-" : "") + "iphone-2-waiting");
    close();
    await b.back();
    launch();
    await until(() => replies().some((m) => m.content === FULL && !m.pending), "the reply after the connection is back", 60000);
    check(NAME + ", no connection, then closed: the message goes out on the next start, once", calls().length === 1 && replies().length === 1, what());
  });

  await step("iPhone: connection lost mid-reply", async function () {
    await fresh();
    launch("count for me");
    await until(() => /two/.test((b.rows()[0] || {}).content || ""), "two words", 60000);
    b.cut();
    await until(() => replies().some((m) => m.content === FULL && !m.pending), "the whole reply", 40000);
    check(NAME + ", connection lost mid-reply: the rest arrives by itself", calls().length === 1, what());
  });

  await step("iPhone: in the background", async function () {
    await fresh();
    b.wordMs = 4000;                                          /* longer than iOS lets an app linger */
    launch("count for me");
    await until(() => /two/.test((b.rows()[0] || {}).content || ""), "two words", 60000);
    sim("launch", udid, "com.apple.Preferences");
    try { await until(() => b.waits >= 1, "iOS to hold the waiting request", 30000); }
    catch (e) {                                               /* what iOS did with it */
      const keep = (f, get) => { try { fs.writeFileSync(path.join(OUT, f), get().slice(-400000)); } catch (x) { fs.writeFileSync(path.join(OUT, f), String(x.message)); } };
      const logs = (p) => execFileSync("xcrun", ["simctl", "spawn", udid, "log", "show", "--last", "1m", "--info", "--style", "compact", "--predicate", p], { encoding: "utf8", maxBuffer: 1 << 28 });
      keep("ios-log.txt", () => logs('process BEGINSWITH "Lumina" AND (eventMessage CONTAINS "ai.lumina" OR eventMessage CONTAINS "ackground")'));
      keep("ios-log-service.txt", () => logs('process == "nsurlsessiond" OR (process == "launchd_sim" AND eventMessage CONTAINS "nsurlsessiond")'));
      keep("ios-crashes.txt", () => execFileSync("sh", ["-c", "ls -lt ~/Library/Logs/DiagnosticReports | head -20; f=$(ls -t ~/Library/Logs/DiagnosticReports/nsurlsessiond* | head -1); head -c 20000 \"$f\""], { encoding: "utf8" }));
      keep("ios-signature.txt", () => execFileSync("sh", ["-c", 'codesign -dvvv --entitlements - "$1" 2>&1', "sh", app], { encoding: "utf8" }));
      throw e;
    }
    await until(() => b.rows()[0].status === "done", "the server to finish", 90000);
    const notes = () => { try { return Number(execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :replies.notes", path.join(data, "Library", "Preferences", id + ".plist")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); } catch (e) { return 0; } };
    await until(() => notes() >= 1, "the notification", 60000);
    check(NAME + ", in the background: iOS waits for the reply and a notification is shown", notes() >= 1, notes());
    launch();                                                 /* signed in, also when iOS closed it meanwhile */
    await until(() => replies().some((m) => m.content === FULL && !m.pending), "the reply on return", 40000);
    check(NAME + ", back from the background: the whole reply is there", calls().length === 1, what());
  });
  close();
}

(async function () {
  fs.mkdirSync(OUT, { recursive: true });
  if (pg.skip) throw new Error("needs Postgres: " + pg.skip);
  const b = await backend();
  try { await ({ web: web, desktop: desktop, ios: ios }[MODE])(b); } finally { b.close(); }
  fs.writeFileSync(path.join(OUT, "results-" + MODE + ".json"), JSON.stringify(results, null, 2));
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? bad.length + " of " + results.length + " failed" : "all " + results.length + " passed");
  process.exit(bad.length ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
