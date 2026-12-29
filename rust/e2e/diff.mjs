// Differential acceptance test: the Node backend and the Rust backend get the
// same requests against the same mock Supabase / NVIDIA / DuckDuckGo. Status
// codes, JSON bodies and streamed bytes must match.
//   node rust/e2e/diff.mjs            (build first: cargo build -p lumina-server)
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RUST_BIN = path.join(ROOT, "rust/target/debug/lumina-server");
const PORTS = { mock: 18500, node: 18501, rust: 18502 };
const MOCK = `http://127.0.0.1:${PORTS.mock}`;

/* ------------------------------------------------------------------ mock */
const usage = new Map();           // token -> units
const tables = { lumina_tasks: [], lumina_task_runs: [], lumina_connectors: [], lumina_settings: [], lumina_push_subs: [] };
const seen = [];                   // payloads the mock NVIDIA received
let nextId = 1;
const planOf = (t) => (/^tok-(free|pro|max|ultra)/.exec(t) || [])[1];

function readBody(req) { return new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); }); }
const send = (res, status, obj, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(obj)); };

const mock = http.createServer(async (req, res) => {
  const url = new URL(req.url, MOCK);
  const body = await readBody(req);
  const auth = (req.headers.authorization || "").replace(/^Bearer /, "");
  // --- Supabase auth
  if (url.pathname === "/auth/v1/user") {
    const p = planOf(auth);
    if (!p) return send(res, 401, { msg: "bad jwt" });
    return send(res, 200, { id: "uid-" + auth, email: auth + "@example.com", app_metadata: { plan: p } });
  }
  const adm = /^\/auth\/v1\/admin\/users\/(.+)$/.exec(url.pathname);
  if (adm) return req.method === "DELETE" ? send(res, 200, {}) : send(res, 200, { id: adm[1], app_metadata: { plan: "ultra" } });
  // --- Supabase REST
  let m = /^\/rest\/v1\/rpc\/(.+)$/.exec(url.pathname);
  if (m) {
    const args = body ? JSON.parse(body) : {};
    if (m[1] === "lumina_usage_hit") { usage.set(auth, (usage.get(auth) || 0) + (args.cost ?? 1)); return send(res, 200, usage.get(auth)); }
    if (m[1] === "lumina_usage_get") return send(res, 200, usage.get(auth) || 0);
    return send(res, 404, { message: "no such function" });
  }
  m = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname);
  if (m) {
    const t = tables[m[1]];
    if (!t) return send(res, 404, { code: "42P01", message: `relation "${m[1]}" does not exist` });
    const eq = [...url.searchParams].filter(([, v]) => v.startsWith("eq.")).map(([k, v]) => [k, v.slice(3)]);
    const match = (r) => eq.every(([k, v]) => String(r[k]) === v);
    if (req.method === "GET") return send(res, 200, t.filter(match));
    if (req.method === "POST") { const rows = [].concat(JSON.parse(body)).map((r) => ({ id: "id-" + nextId++, created_at: "2026-01-01T00:00:00.000Z", enabled: true, ...r })); t.push(...rows); return send(res, 201, rows); }
    if (req.method === "PATCH") { const rows = t.filter(match); rows.forEach((r) => Object.assign(r, JSON.parse(body))); return send(res, 200, rows); }
    if (req.method === "DELETE") { const gone = t.filter(match); gone.forEach((r) => t.splice(t.indexOf(r), 1)); return send(res, 200, gone); }
  }
  // --- NVIDIA chat: answers with what it received so payload differences show up
  if (url.pathname === "/nvidia/chat/completions") {
    const p = JSON.parse(body);
    seen.push(p);
    const text = p.messages.map((x) => (typeof x.content === "string" ? x.content : JSON.stringify(x.content))).join("\n");
    if (p.model === "moonshotai/kimi-k3.1-pro" && !/KEEP_PRIMARY/.test(text)) return send(res, 410, { error: { message: "end of life" } });
    if (/REJECT_EFFORT/.test(text) && p.reasoning_effort) return send(res, 400, { error: { message: "unknown field reasoning_effort" } });
    if (/BAD_REQUEST/.test(text)) return send(res, 400, { error: { message: "plain bad request" } });
    if (/RATE_LIMIT/.test(text)) return send(res, 429, { error: { message: "slow down" } });
    const echo = { model: p.model, n: p.messages.length, roles: p.messages.map((x) => x.role), system: p.messages.filter((x) => x.role === "system").map((x) => String(x.content).slice(0, 40)), max_tokens: p.max_tokens, temperature: p.temperature, reasoning_effort: p.reasoning_effort, stream: p.stream, tools: p.tools ? p.tools.length : 0, last: String(p.messages.at(-1).content).slice(0, 80) };
    if (p.tools && !/TOOLS_DONE/.test(text) && !p.messages.some((x) => x.role === "tool")) {
      return send(res, 200, { choices: [{ message: { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "nonexistent__tool", arguments: "{}" } }] } }] });
    }
    if (!p.stream) return send(res, 200, { choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(echo) } }] });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const content = JSON.stringify(echo);
    let i = 0;
    const tick = () => {
      if (i >= 3) { res.write("data: [DONE]\n\n"); return res.end(); }
      const piece = content.slice(Math.floor((content.length * i) / 3), Math.floor((content.length * (i + 1)) / 3));
      res.write("data: " + JSON.stringify({ choices: [{ delta: { content: piece } }] }) + "\n\n");
      i++; setTimeout(tick, 250);
    };
    return tick();
  }
  if (url.pathname.startsWith("/genai/")) {
    const p = JSON.parse(body); seen.push({ genai: url.pathname, ...p });
    if (url.pathname.includes("klein") && /KLEIN_FAIL/.test(p.prompt)) return send(res, 500, { error: "boom" });
    if (/FILTERED/.test(p.prompt)) return send(res, 200, { artifacts: [{ base64: "", finishReason: "CONTENT_FILTERED" }] });
    return send(res, 200, { artifacts: [{ base64: "iVBORw0KGgo=", finishReason: "SUCCESS", seed: 7 }] });
  }
  if (url.pathname === "/ddg/") {
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end(`<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa&rut=1">Example &amp; A</a><a class="result__snippet" href="x">Snippet <b>one</b></a><a class="result__a" href="http://localhost/x">Local</a><a class="result__a" href="https://example.org/b">B</a><a class="result__snippet">Snippet two</a>`);
  }
  if (url.pathname === "/github/user") return /^(ghp_|github_pat_)/.test(auth) ? send(res, 200, { login: "octo" }) : send(res, 401, {});
  send(res, 404, { error: "mock: " + url.pathname });
});

/* ---------------------------------------------------------------- servers */
function start(kind) {
  const env = { ...process.env, PORT: String(PORTS[kind]), E2E_MOCK: MOCK, SUPABASE_URL: MOCK, SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "svc", NVIDIA_API_KEY: "nv-key", LUMINA_CONNECTOR_KEY: "e2e-connector-key-e2e-connector-key-12", LUMINA_NVIDIA_BASE: MOCK + "/nvidia", LUMINA_GENAI_BASE: MOCK + "/genai/", LUMINA_SEARCH_URL: MOCK + "/ddg/", LUMINA_GITHUB_API: MOCK + "/github", LUMINA_PUBLIC_URL: "https://lumina.test", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "" };
  const child = kind === "node"
    ? spawn("node", ["-r", path.join(ROOT, "rust/e2e/rewrite-fetch.cjs"), "server/server.js"], { cwd: ROOT, env, stdio: "ignore" })
    : spawn(RUST_BIN, [], { cwd: ROOT, env, stdio: "ignore" });
  return child;
}
async function waitUp(port) { for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}/api/health`); return; } catch { await new Promise((r) => setTimeout(r, 100)); } } throw new Error("server did not start on " + port); }

/* --------------------------------------------------------------- requests */
const jsonBody = (o) => JSON.stringify(o);
const T = { free: "tok-free", pro: "tok-pro", ultra: "tok-ultra" };
const msg = (t) => [{ role: "user", content: t }];
const cases = [];
const add = (name, method, p, o = {}) => cases.push({ name, method, path: p, ...o });

add("health", "GET", "/api/health");
add("usage: no auth", "GET", "/api/usage");
add("usage: bad token", "GET", "/api/usage", { token: "tok-bogus" });
add("usage: free", "GET", "/api/usage", { token: T.free });
add("usage: ultra", "GET", "/api/usage", { token: T.ultra });
add("unknown api", "GET", "/api/nope");
add("chat: GET is not chat", "GET", "/api/chat");
add("chat: no auth", "POST", "/api/chat", { body: jsonBody({ model: "lumina-comet", messages: msg("hi") }) });
add("chat: bad json", "POST", "/api/chat", { token: T.free, raw: "{nope" });
add("chat: empty body", "POST", "/api/chat", { token: T.free, raw: "" });
add("chat: unknown model", "POST", "/api/chat", { token: T.free, body: jsonBody({ model: "gpt-9", messages: msg("hi") }) });
add("chat: no model", "POST", "/api/chat", { token: T.free, body: jsonBody({ messages: msg("hi") }) });
add("chat: model locked on free", "POST", "/api/chat", { token: T.free, body: jsonBody({ model: "lumina-aurora", messages: msg("hi") }) });
add("chat: plain", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-comet", messages: msg("hello"), temperature: 0.4, max_tokens: 99 }) });
add("chat: flash temp cap", "POST", "/api/chat", { token: T.free, body: jsonBody({ model: "lumina-flash", messages: msg("x"), temperature: 1.9 }) });
add("chat: flash default temp", "POST", "/api/chat", { token: T.free, body: jsonBody({ model: "lumina-flash", messages: msg("x") }) });
add("chat: effort prompt (non-reasoning)", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-aurora", messages: msg("x"), reasoning_effort: "xhigh" }) });
add("chat: Ultra Brain", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-aurora", messages: msg("x"), reasoning_effort: "ultra" }) });
add("chat: deep think", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-aurora", messages: msg("x"), deep_think: true, max_tokens: 100 }) });
add("chat: eclipse falls back on 410", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-eclipse", messages: msg("hello"), reasoning_effort: "xhigh" }) });
add("chat: eclipse primary kept", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-eclipse", messages: msg("KEEP_PRIMARY"), max_tokens: 20000, deep_think: true }) });
add("chat: reasoning_effort rejected -> retry without", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-guard", messages: msg("REJECT_EFFORT"), reasoning_effort: "low" }) });
add("chat: upstream 400 passes through", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-comet", messages: msg("BAD_REQUEST") }) });
add("chat: upstream 429 passes through", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-comet", messages: msg("RATE_LIMIT") }) });
add("chat: system message merge", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-code", messages: [{ role: "system", content: "be nice" }, { role: "user", content: "x" }] }) });
add("chat: image routes to vision", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-comet", messages: [{ role: "user", content: [{ type: "text", text: "what" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }, { type: "image_url", image_url: { url: "https://evil/x.png" } }] }] }) });
add("chat: garbage roles/content sanitised", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-comet", messages: [{ role: "tool", content: 5 }, null, { role: "assistant", content: { a: 1 } }, { content: "u" }] }) });
add("chat: stream", "POST", "/api/chat", { token: T.pro, stream: true, body: jsonBody({ model: "lumina-comet", stream: true, messages: msg("hello") }) });
add("chat: stream + web search", "POST", "/api/chat", { token: T.pro, stream: true, body: jsonBody({ model: "lumina-comet", stream: true, web_search: true, messages: msg("latest news") }) });
add("chat: web search (non-stream)", "POST", "/api/chat", { token: T.pro, body: jsonBody({ model: "lumina-comet", web_search: true, messages: msg("latest news") }) });
add("chat: stream + upstream error after search", "POST", "/api/chat", { token: T.pro, stream: true, body: jsonBody({ model: "lumina-comet", stream: true, web_search: true, messages: msg("BAD_REQUEST") }) });
add("chat: connectors flag, user has none", "POST", "/api/chat", { token: T.pro, stream: true, body: jsonBody({ model: "lumina-comet", stream: true, connectors: true, messages: msg("hi") }) });
add("chat: usage limit", "POST", "/api/chat", { token: "tok-free-limit", before: () => usage.set("tok-free-limit", 40), body: jsonBody({ model: "lumina-comet", messages: msg("hi") }) });
add("images: no auth", "POST", "/api/images", { body: jsonBody({ prompt: "cat" }) });
add("images: free plan", "POST", "/api/images", { token: T.free, body: jsonBody({ prompt: "cat" }) });
add("images: empty prompt", "POST", "/api/images", { token: T.pro, body: jsonBody({ prompt: "  " }) });
add("images: square (klein)", "POST", "/api/images", { token: T.pro, body: jsonBody({ prompt: "a cat", style: "anime", seed: 5 }) });
add("images: wide (schnell, seed kept)", "POST", "/api/images", { token: T.pro, body: jsonBody({ prompt: "a cat", aspect: "16:9", style: "3d", seed: 5 }) });
add("images: klein fails -> schnell", "POST", "/api/images", { token: T.pro, body: jsonBody({ prompt: "KLEIN_FAIL cat", seed: 9 }) });
add("images: filtered", "POST", "/api/images", { token: T.pro, body: jsonBody({ prompt: "FILTERED" }) });
add("images: bad aspect/style fall back", "POST", "/api/images", { token: T.pro, body: jsonBody({ prompt: "x", aspect: "7:7", style: "zzz", seed: 1 }) });
add("account delete: GET", "GET", "/api/account/delete");
add("account delete: no auth", "POST", "/api/account/delete");
add("account delete: ok", "POST", "/api/account/delete", { token: T.free });
add("tasks: no auth", "GET", "/api/tasks");
add("tasks: list (pro)", "GET", "/api/tasks", { token: T.pro });
add("tasks: create invalid", "POST", "/api/tasks", { token: T.pro, body: jsonBody({ title: "", prompt: "x" }) });
add("tasks: create bad model", "POST", "/api/tasks", { token: T.pro, body: jsonBody({ title: "t", prompt: "p", model: "lumina-code", schedule: "daily", tz: "UTC" }) });
add("tasks: create bad tz", "POST", "/api/tasks", { token: T.pro, body: jsonBody({ title: "t", prompt: "p", model: "lumina-comet", schedule: "daily", tz: "Mars/Base" }) });
add("tasks: create weekly w/o weekday", "POST", "/api/tasks", { token: T.pro, body: jsonBody({ title: "t", prompt: "p", model: "lumina-comet", schedule: "weekly", tz: "UTC" }) });
add("tasks: create once w/o time", "POST", "/api/tasks", { token: T.pro, body: jsonBody({ title: "t", prompt: "p", model: "lumina-comet", schedule: "once", tz: "UTC" }) });
add("tasks: free plan", "POST", "/api/tasks", { token: T.free, body: jsonBody({ title: "t", prompt: "p", model: "lumina-comet", schedule: "daily", tz: "UTC", at_time: "09:00" }) });
add("tasks: create ok", "POST", "/api/tasks", { token: T.pro, body: jsonBody({ title: "  Daily   news ", prompt: "summarise", model: "lumina-comet", schedule: "daily", tz: "Europe/London", at_time: "09:30", web_search: true }) });
add("tasks: list after create", "GET", "/api/tasks", { token: T.pro });
add("tasks: patch nothing", "PATCH", "/api/tasks?id=id-1", { token: T.pro, body: jsonBody({}) });
add("tasks: patch missing", "PATCH", "/api/tasks?id=nope", { token: T.pro, body: jsonBody({ title: "x" }) });
add("tasks: tick without secret", "POST", "/api/tasks/tick");
add("tasks: tick GET", "GET", "/api/tasks/tick");
add("push: bad subscription", "POST", "/api/push", { token: T.pro, body: jsonBody({ endpoint: "http://x", keys: {} }) });
add("push: save", "POST", "/api/push", { token: T.pro, body: jsonBody({ endpoint: "https://push.example/abcdef", keys: { p256dh: "a", auth: "b" } }) });
add("connectors: no auth", "GET", "/api/connectors");
add("connectors: free plan", "GET", "/api/connectors", { token: T.free });
add("connectors: list", "GET", "/api/connectors", { token: T.pro });
add("connectors: bad kind", "POST", "/api/connectors", { token: T.pro, body: jsonBody({ kind: "slack" }) });
add("connectors: google not configured", "POST", "/api/connectors", { token: T.pro, body: jsonBody({ kind: "google" }) });
add("connectors: github oauth not configured", "POST", "/api/connectors", { token: T.pro, body: jsonBody({ kind: "github" }) });
add("connectors: github bad token", "POST", "/api/connectors", { token: T.pro, body: jsonBody({ kind: "github", token: "hello" }) });
add("connectors: github token ok", "POST", "/api/connectors", { token: T.pro, body: jsonBody({ kind: "github", token: "ghp_" + "a".repeat(30) }) });
add("connectors: list after", "GET", "/api/connectors", { token: T.pro });
add("connectors: mcp http url", "POST", "/api/connectors", { token: T.pro, body: jsonBody({ kind: "mcp", url: "http://example.com/mcp" }) });
add("connectors: mcp private url", "POST", "/api/connectors", { token: T.pro, body: jsonBody({ kind: "mcp", url: "https://127.0.0.1/mcp" }) });
add("connectors: patch missing", "PATCH", "/api/connectors?id=nope", { token: T.pro, body: jsonBody({ allow_actions: true }) });
add("connectors: delete", "DELETE", "/api/connectors?id=id-nope", { token: T.pro });
add("connectors: PUT", "PUT", "/api/connectors", { token: T.pro });
add("connectors callback: bad state", "GET", "/api/connectors/callback?state=garbage&code=x", { html: true });
add("connectors callback: cancelled", "GET", "/api/connectors/callback?error=access_denied", { html: true });
add("static: index", "GET", "/", { html: true });
add("static: settings", "GET", "/settings.html", { html: true });
add("static: css", "GET", "/css/main.css", { html: true });
add("static: js", "GET", "/js/plans.js", { html: true });
add("static: not allowlisted", "GET", "/server/shared.js");
add("static: traversal", "GET", "/..%2fserver/.env");
add("static: dotdot", "GET", "/js/../server/shared.js");
add("static: i18n listed", "GET", "/js/i18n/th.js", { html: true });
add("static: i18n not listed", "GET", "/js/i18n/fr.js");
add("options preflight", "OPTIONS", "/api/chat", { headersOnly: ["access-control-allow-origin", "access-control-allow-methods", "access-control-allow-headers"] });

async function hit(kind, c) {
  if (c.before) c.before();
  const headers = { "Content-Type": "application/json" };
  if (c.token) headers.Authorization = "Bearer " + c.token + (c.token.startsWith("tok-free-limit") ? "" : "-" + kind);
  const body = c.method === "GET" || c.method === "OPTIONS" || c.method === "HEAD" ? undefined : c.raw !== undefined ? c.raw : c.body;
  const t0 = Date.now();
  const r = await fetch(`http://127.0.0.1:${PORTS[kind]}${c.path}`, { method: c.method, headers, body });
  let firstChunk = null; const chunks = [];
  if (c.stream) {
    const reader = r.body.getReader();
    for (;;) { const { value, done } = await reader.read(); if (done) break; if (firstChunk === null) firstChunk = Date.now() - t0; chunks.push(Buffer.from(value).toString()); }
  }
  const text = c.stream ? chunks.join("") : await r.text();
  return { status: r.status, text, ct: (r.headers.get("content-type") || "").split(";")[0], route: r.headers.get("x-lumina-route"), headers: c.headersOnly ? Object.fromEntries(c.headersOnly.map((h) => [h, r.headers.get(h)])) : undefined, firstChunk, total: Date.now() - t0, chunks: chunks.length };
}

// key order is not part of the contract: compare parsed JSON, falling back to raw text (SSE, HTML)
const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
const canon = (s) => { try { return JSON.stringify(sortKeys(JSON.parse(s))); } catch { return s; } };
const norm = (s, kind) => s
  .replaceAll("-" + kind, "-X")
  .replace(/"resetsAt":\d+/g, '"resetsAt":0')
  .replace(/"id-\d+"/g, '"id-N"')
  .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "TS")
  .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d\d \w{3} \d{4} [\d:]+ GMT/g, "DATE");

mock.listen(PORTS.mock, async () => {
  const node = start("node"), rust = start("rust");
  const kill = () => { node.kill(); rust.kill(); mock.close(); };
  let failures = 0;
  try {
    await Promise.all([waitUp(PORTS.node), waitUp(PORTS.rust)]);
    for (const c of cases) {
      let a, b;
      try { a = await hit("node", c); } catch (e) { a = { error: String(e) }; }
      try { b = await hit("rust", c); } catch (e) { b = { error: String(e) }; }
      const problems = [];
      if (a.status !== b.status) problems.push(`status node=${a.status} rust=${b.status}`);
      else if (!c.html || a.status !== 200) {
        const [x, y] = [canon(norm(a.text || "", "node")), canon(norm(b.text || "", "rust"))];
        if (x !== y) problems.push(`body differs\n   node: ${x.slice(0, 400)}\n   rust: ${y.slice(0, 400)}`);
      } else if (a.text.length !== b.text.length) problems.push(`html length node=${a.text.length} rust=${b.text.length}`);
      if (a.ct !== b.ct) problems.push(`content-type node=${a.ct} rust=${b.ct}`);
      if ((a.route || null) !== (b.route || null)) problems.push(`x-lumina-route node=${a.route} rust=${b.route}`);
      if (c.headersOnly && JSON.stringify(a.headers) !== JSON.stringify(b.headers)) problems.push(`headers ${JSON.stringify(a.headers)} vs ${JSON.stringify(b.headers)}`);
      if (c.stream && b.status === 200 && b.total > 400 && !(b.firstChunk < b.total - 300)) problems.push(`rust did not stream: first byte ${b.firstChunk}ms of ${b.total}ms`);
      console.log((problems.length ? "FAIL " : "ok   ") + c.name + (c.stream ? `  [stream: first byte rust ${b.firstChunk}ms / node ${a.firstChunk}ms, total ${b.total}ms]` : ""));
      if (problems.length) { failures++; problems.forEach((p) => console.log("   " + p)); }
    }
    // body larger than the 6 MB cap: both must refuse it (Node destroys the socket, Rust answers 413)
    for (const kind of ["node", "rust"]) {
      let outcome;
      try { const r = await fetch(`http://127.0.0.1:${PORTS[kind]}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer tok-pro-" + kind }, body: "x".repeat(7 * 1024 * 1024) }); outcome = r.status === 200 ? "ACCEPTED" : "refused:" + r.status; } catch { outcome = "refused:connection-reset"; }
      const ok = outcome.startsWith("refused");
      console.log((ok ? "ok   " : "FAIL ") + `oversize body (${kind}) -> ${outcome}`);
      if (!ok) failures++;
    }
  } finally { kill(); }
  console.log(failures ? `\n${failures} difference(s)` : `\nall ${cases.length + 2} checks identical`);
  process.exit(failures ? 1 : 0);
});
