/* Test helpers: load server/shared.js against a fake Supabase and a fake
   NVIDIA API, with no network. Each test file runs in its own process
   (node --test), so the env set here only affects that file. */
"use strict";

const http = require("node:http");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SUPA_URL = "https://supabase.test";
const NVIDIA = "https://integrate.api.nvidia.com/v1";
const realFetch = globalThis.fetch;

/* token -> plan. "tok-<plan>" signs in on that plan, anything else is rejected. */
function planOf(token) {
  const m = /^tok-(free|pro|max|ultra|weird)/.exec(token || "");
  return m ? m[1] : null;
}

function json(status, body, headers) {
  return new Response(JSON.stringify(body), { status: status, headers: Object.assign({ "Content-Type": "application/json" }, headers || {}) });
}

function createMock() {
  const state = {
    usage: new Map(),          /* token -> units spent today */
    rpcCalls: [],              /* { fn, token, args } */
    userCalls: 0,
    rpcMissing: false,         /* usage SQL functions not installed */
    refundMissing: false,      /* only the refund migration is missing */
    charges: new Map(),        /* charge id -> { token, cost, refunded } */
    nvidiaCalls: [],           /* payloads NVIDIA received */
    /* (payload, callIndex, init) -> Response | throws; default echoes the model id */
    nvidia: function (payload) {
      return json(200, { model: payload.model, choices: [{ message: { role: "assistant", content: "ok" } }] });
    },
    found: [],                 /* what a web search finds: { url, title, publish_date, excerpts } */
    searches: [],              /* { service, query } of each one */
    searchDown: [],            /* services that refuse: "parallel", "exa", "wikipedia" */
    reports: [],               /* { token, row } inserted into lumina_reports */
    reportsMissing: false      /* the reports migration hasn't run */
  };

  async function fakeFetch(input, init) {
    const url = new URL(typeof input === "string" ? input : input.url || String(input));
    init = init || {};
    const headers = new Headers(init.headers || {});
    const token = (headers.get("authorization") || "").replace(/^Bearer\s+/i, "");

    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return realFetch(input, init);

    if (url.origin === SUPA_URL && url.pathname === "/auth/v1/user") {
      state.userCalls++;
      const plan = planOf(token);
      if (!plan) return json(401, { msg: "invalid JWT" });
      return json(200, { id: "uid-" + token, email: token + "@example.com", app_metadata: plan === "weird" ? { plan: "PLATINUM" } : { plan: plan } });
    }
    if (url.origin === SUPA_URL && url.pathname === "/rest/v1/lumina_reports") {
      if (state.reportsMissing) return json(404, { code: "PGRST205", message: "Could not find the table 'public.lumina_reports'" });
      if (!planOf(token)) return json(401, { message: "JWT expired" });
      state.reports.push({ token: token, apikey: headers.get("apikey"), row: JSON.parse(init.body) });
      return new Response(null, { status: 201 });
    }
    const rpc = url.origin === SUPA_URL && /^\/rest\/v1\/rpc\/(.+)$/.exec(url.pathname);
    if (rpc) {
      const args = init.body ? JSON.parse(init.body) : {};
      state.rpcCalls.push({ fn: rpc[1], token: token, args: args });
      if (state.rpcMissing) return json(404, { message: "function not found" });
      if (rpc[1] === "lumina_usage_hit") {
        state.usage.set(token, (state.usage.get(token) || 0) + (args.cost == null ? 1 : args.cost));
        return json(200, state.usage.get(token));
      }
      if (rpc[1] === "lumina_usage_get") return json(200, state.usage.get(token) || 0);
      if (state.refundMissing) return json(404, { message: "function not found" });
      /* the refund migration: a spend with a charge id, refunded at most once */
      if (rpc[1] === "lumina_usage_reserve") {
        const cost = args.cost == null ? 1 : args.cost;
        state.usage.set(token, (state.usage.get(token) || 0) + cost);
        const id = "charge-" + (state.charges.size + 1);
        state.charges.set(id, { token: token, cost: cost, refunded: false });
        return json(200, { used: state.usage.get(token), charge: id });
      }
      if (rpc[1] === "lumina_usage_refund") {
        const c = state.charges.get(args.charge);
        if (!c || c.token !== token || c.refunded) return json(200, null);
        c.refunded = true;
        state.usage.set(token, Math.max(0, state.usage.get(token) - c.cost));
        return json(200, state.usage.get(token));
      }
      return json(404, { message: "no such function" });
    }
    if (url.href === NVIDIA + "/chat/completions") {
      const payload = JSON.parse(init.body);
      state.nvidiaCalls.push(payload);
      return state.nvidia(payload, state.nvidiaCalls.length - 1, init);
    }
    if (url.hostname === "search.parallel.ai") {
      const a = JSON.parse(init.body).params.arguments;
      state.searches.push({ service: "parallel", query: a.objective, sent: init.body });
      if (state.searchDown.indexOf("parallel") >= 0) return json(429, {});
      return json(200, { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ results: state.found }) }] } });
    }
    if (url.hostname === "mcp.exa.ai") {
      state.searches.push({ service: "exa", query: JSON.parse(init.body).params.arguments.query });
      const result = state.searchDown.indexOf("exa") >= 0
        ? { _meta: { "ai.exa/rateLimited": true }, content: [{ type: "text", text: "You've hit the limit" }], isError: true }
        : { content: [{ type: "text", text: "Title: First\nURL: https://exa.example/1\nPublished: 2026-12-02T15:04:11.000Z\nAuthor: N/A\nHighlights:\nOne\n\n---\n\nTitle: Second\nURL: https://exa.example/2\nPublished: N/A\nAuthor: N/A\nHighlights:\nTwo" }] };
      return new Response("event: message\ndata: " + JSON.stringify({ result: result, jsonrpc: "2.0", id: 1 }) + "\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    if (/\.wikipedia\.org$/.test(url.hostname)) {
      state.searches.push({ service: "wikipedia", query: url.searchParams.get("gsrsearch"), host: url.hostname });
      if (state.searchDown.indexOf("wikipedia") >= 0) return json(503, {});
      return json(200, { query: { pages: { 2: { index: 2, title: "B", fullurl: "https://th.wikipedia.org/wiki/B", extract: "b" }, 1: { index: 1, title: "A", fullurl: "https://th.wikipedia.org/wiki/A", touched: "2026-12-20T00:00:00Z", extract: "a" } } } });
    }
    throw new Error("test tried to reach the network: " + url.href);
  }

  return { state: state, fetch: fakeFetch };
}

/* Fresh copies of the server modules, loaded under `env`.
   env values of undefined delete the variable. */
function load(env) {
  const defaults = {
    SUPABASE_URL: SUPA_URL,
    SUPABASE_ANON_KEY: "anon-test-key",
    NVIDIA_API_KEY: "nvapi-test",
    VERCEL: undefined,
    LUMINA_REQUIRE_AUTH: undefined
  };
  const all = Object.assign(defaults, env || {});
  Object.keys(all).forEach(function (k) {
    if (all[k] === undefined) delete process.env[k];
    else process.env[k] = all[k];
  });
  Object.keys(require.cache).forEach(function (k) {
    if (k.startsWith(path.join(ROOT, "server")) || k.startsWith(path.join(ROOT, "api")) || k === path.join(ROOT, "js", "plans.js")) {
      delete require.cache[k];
    }
  });
  const mock = createMock();
  globalThis.fetch = mock.fetch;
  return {
    mock: mock.state,
    shared: require(path.join(ROOT, "server", "shared.js")),
    plans: require(path.join(ROOT, "js", "plans.js")),
    handler: function (name) { return require(path.join(ROOT, "api", name)); }
  };
}

/* Serve a Vercel-style handler on a random local port for the test. */
async function serve(t, handler) {
  const server = http.createServer(function (req, res) { handler(req, res); });
  await new Promise(function (r) { server.listen(0, "127.0.0.1", r); });
  t.after(function () { return new Promise(function (r) { server.close(r); }); });
  const base = "http://127.0.0.1:" + server.address().port;
  return function request(p, opts) {
    opts = opts || {};
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    if (opts.token) headers.Authorization = "Bearer " + opts.token;
    return realFetch(base + p, {
      method: opts.method || "POST",
      headers: headers,
      body: opts.raw !== undefined ? opts.raw : (opts.body !== undefined ? JSON.stringify(opts.body) : undefined)
    });
  };
}

module.exports = { load: load, serve: serve, json: json, SUPA_URL: SUPA_URL, realFetch: realFetch };
