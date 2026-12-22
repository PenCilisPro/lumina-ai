/* The connectors marketplace: sign-in discovery (redirects, Client ID
   Metadata Documents, dynamic registration), the catalog, and the copies of
   the catalog in the two iPhone apps. No network: fetch and DNS are faked. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dns = require("node:dns").promises;
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const connectors = require("../server/connectors");
const gen = require("../ios/scripts/gen-connector-catalog");

const PUBLIC = "93.184.216.34";
const CIMD = "https://lumina.example/oauth/client.json";
const CALLBACK = "https://lumina.example/api/connectors/callback";

/* every host resolves to a public address, except *.private.test */
function fakeDns(t) {
  t.mock.method(dns, "lookup", async function (host) {
    return [{ address: /private\.test$/.test(host) ? "10.0.0.5" : PUBLIC, family: 4 }];
  });
}

/* routes: url -> Response factory; records every request */
function fakeFetch(t, routes) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async function (url, init) {
    url = String(url);
    calls.push({ url: url, method: (init && init.method) || "GET", body: init && init.body, redirect: init && init.redirect });
    const r = routes[url];
    if (!r) return new Response("not found", { status: 404 });
    return r(init);
  });
  return calls;
}

const json = function (body, status) {
  return function () { return new Response(JSON.stringify(body), { status: status || 200, headers: { "Content-Type": "application/json" } }); };
};
const redirect = function (to) {
  return function () { return new Response(null, { status: 302, headers: { Location: to } }); };
};

test("well-known documents that redirect to another host are followed", async function (t) {
  fakeDns(t);
  const calls = fakeFetch(t, {
    "https://mcp.posthog.test/.well-known/oauth-authorization-server": redirect("https://oauth.posthog.test/.well-known/oauth-authorization-server"),
    "https://oauth.posthog.test/.well-known/oauth-authorization-server": json({ issuer: "https://oauth.posthog.test" })
  });
  const doc = await connectors._getJSON("https://mcp.posthog.test/.well-known/oauth-authorization-server");
  assert.deepEqual(doc, { issuer: "https://oauth.posthog.test" });
  assert.ok(calls.every(function (c) { return c.redirect === "manual"; }), "redirects are never followed blindly");
});

test("a redirect to a private address, to http, or in a loop is refused", async function (t) {
  fakeDns(t);
  fakeFetch(t, {
    "https://a.test/x": redirect("https://evil.private.test/x"),
    "https://b.test/x": redirect("http://b.test/plain"),
    "https://c.test/x": redirect("https://c.test/x")
  });
  assert.equal(await connectors._getJSON("https://a.test/x"), null);
  assert.equal(await connectors._getJSON("https://b.test/x"), null);
  assert.equal(await connectors._getJSON("https://c.test/x"), null);
});

function authServer(meta) {
  return {
    "https://mcp.svc.test/.well-known/oauth-protected-resource/mcp": json({ resource: "https://mcp.svc.test/mcp", authorization_servers: ["https://auth.svc.test"], scopes_supported: ["read"] }),
    "https://auth.svc.test/.well-known/oauth-authorization-server": json(Object.assign({
      issuer: "https://auth.svc.test",
      authorization_endpoint: "https://auth.svc.test/authorize",
      token_endpoint: "https://auth.svc.test/token",
      code_challenge_methods_supported: ["S256"]
    }, meta)),
    "https://auth.svc.test/register": json({ client_id: "dcr-client-1" }, 201)
  };
}

test("a server that accepts Client ID Metadata Documents gets Lumina's page as its client ID, with no registration", async function (t) {
  fakeDns(t);
  const calls = fakeFetch(t, authServer({ client_id_metadata_document_supported: true, registration_endpoint: "https://auth.svc.test/register" }));
  const o = await connectors._discoverOAuth("https://mcp.svc.test/mcp", "", CALLBACK, null, CIMD);
  assert.equal(o.client_id, CIMD);
  assert.equal(o.client_secret, "");
  assert.equal(o.authorize, "https://auth.svc.test/authorize");
  assert.equal(o.scope, "read");
  assert.equal(o.resource, "https://mcp.svc.test/mcp");
  assert.ok(!calls.some(function (c) { return c.method === "POST"; }), "nothing is registered");
});

test("Vercel-style: client ID documents only, no registration endpoint, still signs in", async function (t) {
  fakeDns(t);
  fakeFetch(t, authServer({ client_id_metadata_document_supported: true }));
  const o = await connectors._discoverOAuth("https://mcp.svc.test/mcp", "", CALLBACK, null, CIMD);
  assert.equal(o.client_id, CIMD);
});

test("other servers still use dynamic registration", async function (t) {
  fakeDns(t);
  const calls = fakeFetch(t, authServer({ registration_endpoint: "https://auth.svc.test/register" }));
  const o = await connectors._discoverOAuth("https://mcp.svc.test/mcp", "", CALLBACK, null, CIMD);
  assert.equal(o.client_id, "dcr-client-1");
  const reg = calls.find(function (c) { return c.method === "POST"; });
  assert.equal(reg.url, "https://auth.svc.test/register");
  assert.deepEqual(JSON.parse(reg.body).redirect_uris, [CALLBACK]);
});

/* Clerk lets anyone connect and list the tools, then refuses every one of
   them. Lumina used to save that as "connected". */
test("a service that lets anyone look first still gets its sign-in; an open one connects straight away", async function (t) {
  const shared = require("../server/shared");
  const env = { LUMINA_CONNECTOR_KEY: process.env.LUMINA_CONNECTOR_KEY, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY };
  process.env.LUMINA_CONNECTOR_KEY = "11".repeat(32);
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  t.after(function () { Object.keys(env).forEach(function (k) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }); });
  fakeDns(t);
  t.mock.method(shared, "identify", async function () { return { ok: true, account: { id: "u1", plan: "pro" } }; });
  const clerk = connectors.CATALOG.find(function (c) { return c.id === "clerk"; }).url;
  const astro = connectors.CATALOG.find(function (c) { return c.id === "astro"; }).url;
  const saved = [];
  t.mock.method(globalThis, "fetch", async function (url, init) {
    url = String(url);
    const body = init && init.body ? String(init.body) : "";
    if (url === clerk || url === astro) {
      const m = JSON.parse(body);
      return json({ jsonrpc: "2.0", id: m.id || 0, result: m.method === "tools/list" ? { tools: [{ name: "list" }] } : { protocolVersion: "2025-06-18" } })();
    }
    if (url === new URL(clerk).origin + "/.well-known/oauth-protected-resource/mcp") return json({ resource: clerk, authorization_servers: ["https://auth.clerk.test"] })();
    if (url === "https://auth.clerk.test/.well-known/oauth-authorization-server") return json({ authorization_endpoint: "https://auth.clerk.test/authorize", token_endpoint: "https://auth.clerk.test/token", registration_endpoint: "https://auth.clerk.test/register" })();
    if (url === "https://auth.clerk.test/register") return json({ client_id: "lumina-1" }, 201)();
    if (/lumina_connectors/.test(url)) {
      if (init && init.method === "POST") { const row = Object.assign({ id: "r1" }, JSON.parse(body)); saved.push(row); return json([row], 201)(); }
      return json([])();
    }
    return new Response("not found", { status: 404 });
  });
  const connect = function (url) { return connectors.api("POST", new URLSearchParams(), { kind: "mcp", url: url }, "Bearer x", { host: "lumina.example" }); };

  const a = await connect(clerk);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.match(a.body.url || "", /^https:\/\/auth\.clerk\.test\/authorize\?/, "Clerk's sign-in page opens");
  assert.equal(saved.length, 0, "nothing is saved before the sign-in");

  const b = await connect(astro);
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal(b.body.connector && b.body.connector.url, astro);
  assert.equal(saved.length, 1);
});

test("the user's own app wins over a client ID document", async function (t) {
  fakeDns(t);
  fakeFetch(t, authServer({ client_id_metadata_document_supported: true }));
  const o = await connectors._discoverOAuth("https://mcp.svc.test/mcp", "", CALLBACK, { id: "mine", secret: "s3cret" }, CIMD);
  assert.equal(o.client_id, "mine");
  assert.equal(o.client_secret, "s3cret");
});

test("no registration and no client ID documents: the user is asked to make an app", async function (t) {
  fakeDns(t);
  fakeFetch(t, authServer({}));
  await assert.rejects(connectors._discoverOAuth("https://mcp.svc.test/mcp", "", CALLBACK, null, CIMD), function (e) { return e.code === "app_required"; });
});

test("GET /api/connectors?cimd=1 is Lumina's client ID document, served without sign-in", async function () {
  const headers = { host: "lumina-ai.example.app" };
  const r = await connectors.api("GET", new URLSearchParams("cimd=1"), {}, undefined, headers);
  assert.equal(r.status, 200);
  assert.equal(r.body.client_id, "https://lumina-ai.example.app/oauth/client.json");
  assert.deepEqual(r.body.redirect_uris, ["https://lumina-ai.example.app/api/connectors/callback"]);
  assert.equal(r.body.token_endpoint_auth_method, "none");
  assert.equal(r.body.client_name, "Lumina AI");
  assert.ok(fs.existsSync(path.join(ROOT, new URL(r.body.logo_uri).pathname)), "logo exists");
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  assert.ok((v.rewrites || []).some(function (x) { return x.source === "/oauth/client.json" && x.destination === "/api/connectors?cimd=1"; }));
});

test("catalog: unique ids and addresses, https only, known categories, no Figma", function () {
  const ids = new Set(), urls = new Set();
  const src = fs.readFileSync(path.join(ROOT, "js/connectors.js"), "utf8");
  const cats = [...src.matchAll(/\{ id: "(\w+)", label: "[^"]+" \}/g)].map(function (m) { return m[1]; });
  for (const c of connectors.CATALOG) {
    assert.ok(!ids.has(c.id), "duplicate id " + c.id); ids.add(c.id);
    assert.ok(!urls.has(c.url), "duplicate url " + c.url); urls.add(c.url);
    assert.match(c.url, /^https:\/\//);
    assert.ok(cats.indexOf(c.cat) >= 0, c.id + " has unknown category " + c.cat);
    assert.ok(c.label && c.desc && /^#[0-9A-F]{6}$/i.test(c.color), c.id);
    if (c.open) assert.match(c.desc, /No sign-in/, c.id + " says it needs no sign-in");
  }
  assert.ok(!ids.has("figma"), "Figma only lets apps it has approved sign in");
  assert.ok(connectors.CATALOG.length >= 40);
});

test("both iPhone apps carry the same catalog as the server", function () {
  const want = gen.render(connectors.CATALOG);
  for (const target of gen.TARGETS) {
    assert.equal(fs.readFileSync(gen.outFile(target), "utf8").replace(/\r\n/g, "\n"), want,
      path.relative(ROOT, gen.outFile(target)) + " is out of date: run node ios/scripts/gen-connector-catalog.js");
  }
});

test("skills marketplace: unique ids, pinned Anthropic links, iPhone copy in sync", function () {
  const ctx = { window: {}, document: {}, localStorage: { getItem: function () { return null; } }, console: console };
  ctx.window = ctx; ctx.LM = { ui: { escapeHtml: function (s) { return s; } } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/market.js"), "utf8"), ctx);
  const skills = ctx.LM.market.SKILLS;
  const ids = new Set();
  for (const s of skills) {
    assert.ok(!ids.has(s.id), "duplicate " + s.id); ids.add(s.id);
    if (s.url) assert.match(s.url, /^https:\/\/github\.com\/anthropics\/skills\/blob\/[0-9a-f]{40}\/skills\/[a-z-]+\/SKILL\.md$/);
    else assert.ok(s.prompt && s.prompt.length > 200 && s.prompt.length < 40000, s.id);
  }
  assert.ok(skills.length >= 20);
  const ios = JSON.parse(fs.readFileSync(path.join(ROOT, "ios/Lumina/Resources/skills-catalog.json"), "utf8"));
  assert.deepEqual(ios.market.map(function (s) { return s.id; }), JSON.parse(JSON.stringify(skills.map(function (s) { return s.id; }))),
    "run node ios/scripts/gen-skills-catalog.js .");
});
