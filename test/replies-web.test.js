/* js/replies.js (the page's side of replies that go on without the app) and
   what the page, the service worker and both dev servers must agree on.
   tools/offline-check.js does the same in a real browser.              */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

/* api(method, path, body) -> { status, body } | throws (no connection) */
function page(api, opts) {
  const store = new Map(Object.entries((opts && opts.store) || {}));
  const listeners = {};
  const on = (k, f) => { (listeners[k] = listeners[k] || []).push(f); };
  const off = (k, f) => { listeners[k] = (listeners[k] || []).filter((x) => x !== f); };
  const calls = [];
  const ctx = {
    navigator: { onLine: true, userAgent: "", platform: "", maxTouchPoints: 0 }, crypto: globalThis.crypto, console: console,
    setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), clearTimeout: clearTimeout, URL: URL, Date: Date,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    document: { hidden: false, addEventListener: on }, addEventListener: on, removeEventListener: off, matchMedia: () => ({ matches: false }),
    fetch: async function (url, init) {
      const p = String(url).replace("https://s.test/rest/v1/", "");
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ path: p, body: body });
      const r = api(p, body, calls.length);
      if (!r) throw new TypeError("Failed to fetch");
      return { ok: r.status < 400, status: r.status, text: async () => JSON.stringify(r.body) };
    }
  };
  ctx.window = ctx;
  ctx.LM = { supabaseConfig: { url: "https://s.test", anonKey: "k" }, auth: { isConfigured: () => true, getSession: async () => ({ access_token: "t" }) } };
  vm.createContext(ctx);
  vm.runInContext(read("js/replies.js"), ctx);
  return { R: ctx.LM.replies, ctx: ctx, calls: calls, store: store, fire: (k) => (listeners[k] || []).slice().forEach((f) => f({})) };
}
const settle = (ms) => new Promise((r) => setTimeout(r, ms || 60));

test("following a reply survives a lost connection and ends with the finished row", async function () {
  const seen = [];
  const answers = [{ status: 200, body: [{ id: "a", status: "running", content: "One" }] }, null, { status: 500, body: {} },
    { status: 200, body: [{ id: "a", status: "done", content: "One two" }] }];
  const p = page(() => answers.shift());
  const row = await p.R.follow("a", (r) => seen.push(r.content));
  assert.equal(row.content, "One two");
  assert.deepEqual(seen, ["One"]);
});

test("a reply the server never heard of ends at once", async function () {
  const p = page(() => ({ status: 200, body: [] }));
  assert.equal(await p.R.follow("a"), null);
});

test("without the migration nothing is ever sent again by itself", async function () {
  const p = page(() => ({ status: 404, body: { code: "PGRST205" } }), { store: { "lumina.replies.on.v1": "1" } });
  assert.equal(p.R.supported(), true);
  assert.equal(await p.R.follow("a"), null);
  assert.equal(p.R.supported(), false);
});

test("Stop pressed offline is delivered later, and until the server knows the reply", async function () {
  let n = 0;
  const p = page(() => ({ status: 200, body: n++ ? "stopped" : null }));
  p.ctx.navigator.onLine = false;
  p.R.stop("a");
  await settle();
  assert.equal(p.calls.length, 0);
  p.ctx.navigator.onLine = true;
  p.fire("online");
  await settle(100);
  assert.deepEqual(p.calls.map((c) => c.body), [{ p_id: "a" }, { p_id: "a" }]);
  assert.equal(p.store.get("lumina.replies.stops.v1"), "{}");
});

test("a reply that ends while the page is hidden is marked seen only once it's looked at", async function () {
  const p = page(() => ({ status: 200, body: null }));
  p.ctx.document.hidden = true;
  p.R.ended({ id: "a", ok: true });
  await settle();
  assert.equal(p.calls.length, 0, "so the server's notification still goes out");
  p.ctx.document.hidden = false;
  p.fire("visibilitychange");
  await settle();
  assert.deepEqual(p.calls[0].body, { p_ids: ["a"] });
});

test("the desktop app says it itself, and tells the server so", async function () {
  const p = page(() => ({ status: 200, body: null }));
  const shown = [];
  p.ctx.luminaDesktop = { replyDone: (o) => shown.push(o) };
  p.ctx.document.hidden = true;
  p.R.ended({ id: "a", conversation: "c", title: "T", body: "B", ok: true });
  await settle();
  assert.equal(shown[0].conversation, "c");
  assert.equal(p.calls.length, 1);
});

test("the outbox outlives the page", function () {
  const p = page(() => null);
  p.R.box.put({ id: "a", conv: "c", msg: "m" });
  const q = page(() => null, { store: Object.fromEntries(p.store) });
  assert.equal(q.R.box.get("a").conv, "c");
  q.R.box.drop("a");
  assert.equal(q.R.box.all().length, 0);
});

test("reply ids are v4 uuids, also without crypto.randomUUID", function () {
  const p = page(() => null);
  p.ctx.crypto = { getRandomValues: (b) => globalThis.crypto.getRandomValues(b) };
  assert.match(p.R.uuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("the module is loaded, cached offline and served everywhere chat.js is", function () {
  const html = read("index.html");
  assert.ok(html.indexOf("js/replies.js") > 0 && html.indexOf("js/replies.js") < html.indexOf("js/chat.js"));
  assert.match(read("settings.html"), /js\/replies\.js/);
  assert.match(read("sw.js"), /"\/js\/replies\.js"/);
  assert.match(read("server/server.js"), /"\/js\/replies\.js"/);
  assert.match(read("rust/lumina-server/src/static_routes.rs"), /"\/js\/replies\.js"/);
});
