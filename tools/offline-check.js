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
  const state = { calls: [], told: [], wordMs: 250, stopped: 0, waits: 0, hits: 0 };

  env.mock.nvidia = function (payload) {
    state.calls.push(payload);
    const enc = new TextEncoder();
    let i = 0, off = false;
    return new Response(new ReadableStream({
      pull: async function (c) {
        if (i >= WORDS.length) { c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); return; }
        await wait(state.wordMs);
        if (off) return;
        c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ index: 0, delta: { content: (i ? " " : "") + WORDS[i++] } }] }) + "\n\n"));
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
    state.hits++;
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
    reset: function () { db.sql("delete from lumina_replies; delete from lumina_usage; delete from lumina_conversations;"); state.calls.length = 0; state.told.length = 0; state.stopped = 0; state.waits = 0; state.wordMs = 250; },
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

/* Left open with a full account and every kind of unfinished reply: does the
   offline code loop, pile up memory or keep the page busy? */
function seedLeftOpen() {
  if (localStorage.getItem("seeded")) return;
  const now = Date.now(), chats = [], box = {};
  const words = "Some longer text with **bold** and a list. ".repeat(50);
  const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  for (let i = 0; i < 40; i++) {
    const messages = [];
    for (let j = 0; j < 60; j++) messages.push({ id: "m" + i + "-" + j, role: j % 2 ? "assistant" : "user", content: words, createdAt: now - 1e7 });
    chats.push({ id: "c" + i, title: "Chat " + i, model: "Lumina Flash 1.5", messages: messages, createdAt: now - 1e7, updatedAt: now - 1e6 - i });
  }
  const left = (c, n, pending, age) => chats[c].messages.push({ id: "p" + n, role: "assistant", content: "", createdAt: now - age, replyId: id(n), pending: pending });
  const entry = (c, n, sent) => { box[id(n)] = { id: id(n), conv: c, msg: "p" + n, at: now, sent: sent, tried: sent, opts: { model: "lumina-flash" } }; };
  left(0, 1, "sent", 1000);                          /* another device's, and the server has no such reply */
  left(1, 2, "sent", 36e5);                          /* the same, an hour old */
  left(2, 3, "queued", 1000);                        /* waiting on another device */
  left(3, 4, "sent", 1000); entry("c3", 4, true);    /* ours, never arrived */
  left(4, 5, "queued", 1000); entry("c4", 5, false); /* ours, still to send */
  entry("gone", 6, true);                            /* its chat was deleted */
  localStorage.setItem("lumina.conversations.v1", JSON.stringify(chats));
  localStorage.setItem("lumina.outbox.v1", JSON.stringify(box));
  localStorage.setItem("lumina.replies.stops.v1", JSON.stringify({ [id(7)]: now }));
  localStorage.setItem("lumina.replies.on.v1", "1");
  localStorage.setItem("lumina_bot_met_lumi", "1");
  localStorage.setItem("seeded", "1");
}
async function leftOpen(b, page, name, secs) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const read = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    return { mb: Math.round(m.JSHeapUsedSize / 1e5) / 10, nodes: m.Nodes, listeners: m.JSEventListeners, busy: m.TaskDuration, at: m.Timestamp, hits: b.hits };
  };
  await wait(15000);
  const a = await read();
  for (let i = 0; i < 6; i++) {
    b.cut(true); await page.evaluate(() => window.dispatchEvent(new Event("offline"))); await wait(secs * 40);
    await b.back(); await page.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(secs * 960 / 6);
  }
  const z = await read();
  const r = { start: a.mb + " MB", end: z.mb + " MB", nodes: [a.nodes, z.nodes], listeners: [a.listeners, z.listeners], busyPercent: Math.round(1000 * (z.busy - a.busy) / (z.at - a.at)) / 10, requestsPerMinute: Math.round(60 * (z.hits - a.hits) / (z.at - a.at)), modelCalls: b.calls.length };
  console.log(name + " " + JSON.stringify(r));
  check(name + ": memory, work and requests stay flat", z.mb - a.mb < 15 && r.busyPercent < 25 && r.requestsPerMinute < 120 && b.calls.length === 2, r);
}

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

  for (const at of ["/index.html", "/index.html?view=bot"]) await scenario("left open", async function () {
    b.reset(); b.wordMs = 40;
    const ctx = await device();
    await ctx.addInitScript(seedLeftOpen);
    const page = await ctx.open(at, at.includes("bot") ? "#bot-input" : undefined);
    await leftOpen(b, page, "left open, " + at, 150);
    await ctx.close();
  });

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
    check("offline, then closed: sent once on the next start, both questions in it", b.calls.length === 2 && sent.slice(-2).join("|") === "first question|second question", { n: b.calls.length, sent: sent });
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
    await page.click("#composer-send");
    await until(() => b.rows()[0].status === "stopped", "the server to stop");
    await until(() => b.stopped === 1, "the model to be cut off");
    check("Stop: ends on the server too, and keeps what was written", /Generation stopped/.test(await last(page)) && /two/.test(await last(page)) && b.rows()[0].content !== FULL, await last(page));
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

    await say("stop this one");
    await until(() => b.rows().filter((r) => r.status === "running").length === 1, "the fourth reply to start");
    await page.click("#bot-send");
    await until(() => b.rows().filter((r) => r.status === "stopped").length === 1, "the server to stop");
    check("Lumina Bot: Stop also stops the server", await done(), b.rows().map((r) => r.status));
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

  await scenario("left open", async function () {
    b.reset(); b.wordMs = 40;
    const { app, page } = await launch();
    await page.evaluate(() => { LM.storage.onChange = null; });
    await page.evaluate(seedLeftOpen);
    await page.reload(); await page.waitForSelector("#composer-input");
    const mem = () => app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.type + " " + Math.round(m.memory.workingSetSize / 1024) + " MB, " + Math.round(m.cpu.percentCPUUsage) + "% CPU"));
    await wait(10000); await mem();
    console.log("desktop, at the start: " + (await mem()).join("; "));
    await leftOpen(b, page, "desktop left open", 150);
    console.log("desktop, at the end: " + (await mem()).join("; "));
  });
  if (process.env.ONLY === "left open") { await quit(); return; }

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
    /* only now: Chrome writes its storage every few seconds, so the app killed above may have to
       read its last reply from the server again, and a wiped server would make it ask twice */
    await wait(1500); b.reset();
    await page.evaluate(() => LM.chat.newChat());
    await type(page, "count for me");
    await said(page, /two/, "two words");
    await quit();
    await until(() => b.rows()[0].status === "done", "the server to finish");
    ({ app, page } = await launch());
    await page.click(".conv-item .conv-title");
    await said(page, FULL_RE, "the reply after starting again");
    check("desktop, app killed mid-reply: the whole reply is there on the next start", b.calls.length === 1 && b.rows()[0].meta.source === "desktop", { meta: b.rows()[0].meta, asked: asked() });

    /* the network goes away while the computer still thinks it's online */
    await page.evaluate(() => LM.chat.newChat());
    b.cut(true);
    await type(page, "are you there");
    await said(page, /Waiting to send|sends by itself/, "the waiting note");
    await shot(page, "desktop-offline");
    await b.back();
    await said(page, FULL_RE, "the reply once Lumina can be reached", 60000);
    check("desktop, Lumina unreachable: the message goes out by itself later, once", b.calls.length === 2, asked());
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
    sim("launch", udid, id);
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
