/* The Marketplace page (marketplace.html): the public list's rules, that
   strangers' words stay plain text, and that every way in still works. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
/* Windows checkouts use CRLF; the generator writes LF */
const read = function (p) { return fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n"); };
const { CATALOG } = require("../server/connectors");
const { pick } = require("../tools/registry-snapshot");

function entry(o) {
  o = o || {};
  return {
    server: Object.assign({ name: "com.example/tasks", title: "Example Tasks", description: "Read and add tasks in your Example account.",
      remotes: [{ type: "streamable-http", url: "https://mcp.example.com/mcp" }] }, o.server),
    _meta: { "io.modelcontextprotocol.registry/official": Object.assign({ status: "active", updatedAt: "2026-12-01T00:00:00Z" }, o.meta) }
  };
}

test("public list: keeps a server only when its publisher runs it on their own domain", function () {
  const ok = pick([entry()]);
  assert.deepEqual(ok.rows, [["example.com", "Example Tasks", "Read and add tasks in your Example account.", "https://mcp.example.com/mcp"]]);
  const remote = function (url, more) { return { server: { remotes: [Object.assign({ type: "streamable-http", url: url }, more)] } }; };
  [
    ["not active", { meta: { status: "deleted" } }],
    ["runs on your computer only", { server: { remotes: [] } }],
    ["another domain", remote("https://evil.test/mcp")],
    ["a look-alike domain", remote("https://notexample.com/mcp")],
    ["only a GitHub account", { server: { name: "io.github.someone/tasks", remotes: [{ type: "streamable-http", url: "https://someone.github.io/mcp" }] } }],
    ["free hosting", { server: { name: "dev.workers.me/tasks", remotes: [{ type: "streamable-http", url: "https://x.me.workers.dev/mcp" }] } }],
    ["not https", remote("http://mcp.example.com/mcp")],
    ["a password in the address", remote("https://a:b@mcp.example.com/mcp")],
    ["a placeholder", remote("https://mcp.example.com/{team}/mcp")],
    ["a required key", remote("https://mcp.example.com/mcp", { headers: [{ name: "X-Key", isRequired: true }] })],
    ["no real description", { server: { description: "Tasks" } }],
    ["gambling", { server: { title: "Example Casino", description: "Casino slots and betting for everyone to play." } }]
  ].forEach(function (x) { assert.equal(pick([entry(x[1])]).rows.length, 0, x[0]); });
  const many = Array.from({ length: 6 }, function (_, i) { return entry(Object.assign({}, remote("https://m" + i + ".example.com/mcp"))); });
  assert.equal(pick(many).rows.length, 0, "a domain with more than 5 servers");
  assert.equal(pick([entry(), entry()]).rows.length, 1, "the same address twice");
});

test("public list: the shipped copy matches its own count and rules", function () {
  const info = JSON.parse(read("assets/registry/index.json"));
  const own = new Set(CATALOG.map(function (c) { return c.url; }));
  let n = 0;
  for (let i = 0; i < info.parts; i++) {
    JSON.parse(read("assets/registry/part-" + i + ".json")).forEach(function (r) {
      n++;
      const u = new URL(r[3]);
      if (r.length !== 4 || u.protocol !== "https:" || !(u.hostname.replace(/^www\./, "") === r[0] || u.hostname.endsWith("." + r[0])) || own.has(r[3]) || /[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(r[1] + r[2])) assert.fail(JSON.stringify(r));
    });
  }
  assert.equal(n, info.count);
  assert.ok(info.count < info.listed);
});

function page() {
  const ctx = { console: console, URL: URL, setTimeout: setTimeout, clearTimeout: clearTimeout };
  ctx.window = ctx;
  ctx.LM = {
    ui: { escapeHtml: function (s) { return s.replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); } },
    connectors: { isConnected: function () { return false; } }
  };
  vm.createContext(ctx);
  vm.runInContext(read("js/market-page.js"), ctx);
  return ctx.LM.marketPage;
}

test("public list: a stranger's name or description can't add markup, and isn't translated", function () {
  const bad = '<img src=x onerror="alert(1)">';
  const html = page()._pubHtml({ i: 1, by: bad, name: bad, desc: bad, url: "https://x.test/" });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<strong data-no-i18n>/);
  assert.match(html, /<span data-no-i18n>/);
  assert.match(html, /Not checked/);
});

test("search: every word must match, and names count more than descriptions", function () {
  const score = page()._score;
  const s = function (name, desc, q) { return score(name, (name + " " + desc).toLowerCase(), q.split(" ")); };
  assert.equal(s("Notion", "Pages and notes", "notion calendar"), 0);
  assert.ok(s("Notion", "Pages", "notion") > s("Notion Helper", "Pages", "notion"));
  assert.ok(s("Notion Helper", "", "notion") > s("My Notion", "", "notion"));
  assert.ok(s("My Notion", "", "notion") > s("Notes", "Works with Notion", "notion"));
});

test("the page's own connector list is the server's", function () {
  const { renderWeb } = require("../ios/scripts/gen-connector-catalog");
  assert.equal(read("js/connector-catalog.js"), renderWeb(CATALOG), "run: node ios/scripts/gen-connector-catalog.js");
});

test("both servers and the offline copy know the page's files", function () {
  const need = ["marketplace.html", "assets/registry/index.json"].concat(
    read("marketplace.html").match(/(?:src|href)="((?:js|css)\/[^"]+)"/g).map(function (m) { return m.replace(/^[a-z]+="|"$/g, ""); }),
    Array.from({ length: JSON.parse(read("assets/registry/index.json")).parts }, function (_, i) { return "assets/registry/part-" + i + ".json"; }));
  const js = read("server/server.js"), rs = read("rust/lumina-server/src/static_routes.rs"), sw = read("sw.js");
  need.forEach(function (f) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), f);
    assert.ok(js.includes('"/' + f + '", "' + f + '"'), "server.js: " + f);
    assert.ok(rs.includes('("/' + f + '", "' + f + '")'), "static_routes.rs: " + f);
    if (!/^assets/.test(f)) assert.ok(sw.includes('"/' + f + '"'), "sw.js: " + f);
  });
  assert.doesNotMatch(sw, /assets\/registry/, "the long list is loaded only when it's needed");
});

test("Settings: old links lead to the marketplace, and no setting is gone", function () {
  const settings = read("js/settings.js"), html = read("settings.html");
  ["#sec-marketplace", "#sec-skills", "#sec-connectors"].forEach(function (h) { assert.ok(settings.includes('"' + h + '"'), h); });
  assert.match(html, /class="nav-out"[^>]*>|href="marketplace\.html"/);
  ["dd-ui-language", "chk-reply-notify", "theme-options", "accent-options", "chk-legacy-models", "txt-system-prompt", "dd-response-length", "chk-memory",
    "btn-clear-memory", "chk-pc-enabled", "chk-pc-tray", "chk-pc-login", "txt-pc-name", "btn-pc-add", "share-root", "btn-clear-chats", "btn-delete-account",
    "btn-upd", "btn-upd-page", "upd-progress", "about-version"].forEach(function (id) { assert.ok(html.includes('id="' + id + '"'), id); });
  /* nothing in the app still points at the old sections */
  fs.readdirSync(path.join(ROOT, "js")).filter(function (f) { return /\.js$/.test(f); }).forEach(function (f) {
    assert.doesNotMatch(read("js/" + f), /settings\.html[^"' ]*#sec-(marketplace|skills|connectors)/, f);
  });
});

test("the moving rows: both copies can be pressed, only the first is for keyboards, and a page swipe still works", function () {
  const js = read("js/market-page.js"), css = read("css/market.css");
  assert.doesNotMatch(js, /mk-set"[^>]* inert/, "an inert copy would ignore presses half of the time");
  assert.match(js, /mk-set" aria-hidden="true">' \+ r\.join\(""\)\.replace\(\/<button \/g, '<button tabindex="-1" '\)/);
  assert.match(css, /\.mk-rail \{[^}]*touch-action: pan-y/);
  assert.match(js, /still\(\)[^;]*\)\s*anim\.pause\(\)/, "less motion: the rows stand still");
});
