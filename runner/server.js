#!/usr/bin/env node
/* Lumina runner — gives Lumina Code (web, iPhone) and Lumina Bot a
   computer on your VM.

   HTTP API (JSON; every /v1 call needs "Authorization: Bearer <Lumina
   access token>" from an account on LUMINA_RUNNER_ALLOW):
     GET  /health          -> { ok }                    no sign-in
     GET  /v1/info         -> { platform, shell, cwd, tools, limits }
     POST /v1/describe     { call }      -> { risk, title, detail, preview }
     POST /v1/run          { id, call }  -> { ok, output, summary, exitCode? }
     POST /v1/cancel       { id }        -> { ok }
     POST /v1/reset        {}            -> { ok }  deletes your workspace
     POST /v1/desktop      {}            -> { url, width, height }  starts the
                                            VM's screen; url opens the viewer
     GET  /v1/control      -> { held }   true while you hold the screen

   The VM's screen (Xvfb + Chromium in your container, runner/sandbox/
   desktop.sh) is shown by the viewer page this runner serves at /desktop,
   over two WebSockets (lib/desktop.js): the screen itself through VNC, and
   Lumina's cursor and who has control. While you have control, /v1/run
   answers 409 { control: true } and the apps wait.

   call = { name, args } with the same tools and arguments as the desktop
   app (desktop/lib/tools.js): read_file, write_file, edit_file, list_dir,
   glob, grep, bash, web_fetch. Everything runs in your own Docker
   container (runner/lib/sandbox.js), never on the VM itself.

   Asking before a command runs happens in the app, exactly as on the
   desktop: /v1/describe returns the same risk names ("exec", "edit", …).
   The runner's own protection is the allowlist, the limits and the
   container.                                                          */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { createAuth } = require("./lib/auth");
const { createLimiter, createGate } = require("./lib/limits");
const { createSandbox, cap } = require("./lib/sandbox");
const { createLocalSandbox } = require("./lib/local-sandbox");
const { createDesktop } = require("./lib/desktop");
const ws = require("./lib/ws");

const VERSION = "1.1.0";
const TOOLS = ["read_file", "write_file", "edit_file", "list_dir", "glob", "grep", "bash", "web_fetch", "computer"];
const FILE_TOOLS = { read_file: 1, write_file: 1, edit_file: 1, list_dir: 1, glob: 1, grep: 1, web_fetch: 1 };
const MAX_BODY = 2 * 1024 * 1024;
const WORKSPACE = "/workspace";

/* the risk names match desktop/lib/tools.js describe(), so the apps'
   permission settings (Ask / Allow / Block per kind) work unchanged */
function describe(call) {
  const name = call && call.name;
  const a = (call && call.args) || {};
  const where = function (p) { return path.posix.resolve(WORKSPACE, String(p || ".")); };
  if (name === "read_file" || name === "list_dir" || name === "glob" || name === "grep") {
    return { risk: "read", path: where(a.path), title: "", detail: where(a.path) };
  }
  if (name === "write_file" || name === "edit_file") {
    let preview;
    if (name === "edit_file") {
      preview = String(a.old_string || "").split(/\r?\n/).map(function (l) { return "- " + l; }).join("\n") + "\n" +
                String(a.new_string || "").split(/\r?\n/).map(function (l) { return "+ " + l; }).join("\n");
    } else {
      const lines = String(a.content || "").split(/\r?\n/);
      preview = lines.slice(0, 40).map(function (l) { return "+ " + l; }).join("\n") + (lines.length > 40 ? "\n… " + (lines.length - 40) + " more lines" : "");
    }
    return { risk: "edit", path: where(a.path), title: name === "edit_file" ? "Edit file on your VM" : "Write file on your VM", detail: where(a.path), preview: cap(preview, 6000) };
  }
  if (name === "bash") return { risk: "exec", title: "Run command on your VM (bash)", detail: String(a.command || "") + (a.cwd ? "\n(in " + a.cwd + ")" : "") };
  if (name === "web_fetch") return { risk: "net-read", title: "Fetch", detail: String(a.url || "") };
  if (name === "computer") {
    const act = String(a.action || "");
    if (act === "screenshot" || act === "cursor_position") return { risk: "screen", title: "Look at your VM's screen", detail: "Take a screenshot" };
    return { risk: "computer", title: "Use your VM's mouse and keyboard", detail: describeAction(a) };
  }
  return { risk: "unknown", title: "Unknown tool", detail: String(name) };
}

function describeAction(a) {
  switch (a.action) {
    case "click": case "double_click": case "right_click": case "move":
      return String(a.action).replace("_", " ") + " at (" + a.x + ", " + a.y + ")";
    case "type": return "type: " + String(a.text || "").slice(0, 200);
    case "key": return "press: " + String(a.keys || "");
    case "scroll": return "scroll " + (a.direction || "down") + " at (" + a.x + ", " + a.y + ")";
    default: return String(a.action || "");
  }
}

const PUBLIC = path.join(__dirname, "public");
const NOVNC = path.join(__dirname, "node_modules", "@novnc", "novnc");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };

function readSupabaseConfig() {
  try {
    const src = fs.readFileSync(path.join(__dirname, "..", "js", "supabase-config.js"), "utf8");
    const u = src.match(/\burl:\s*"([^"]*)"/);
    const a = src.match(/\banonKey:\s*"([^"]*)"/);
    return { url: u ? u[1] : "", anon: a ? a[1] : "" };
  } catch (e) { return { url: "", anon: "" }; }
}

function configFromEnv(env) {
  const file = readSupabaseConfig();
  return {
    port: Number(env.PORT) || 8787,
    host: env.HOST || "127.0.0.1",
    supabaseUrl: env.SUPABASE_URL || file.url,
    supabaseAnonKey: env.SUPABASE_ANON_KEY || file.anon,
    allow: env.LUMINA_RUNNER_ALLOW || "",
    origins: env.LUMINA_RUNNER_ORIGINS || "https://lumina-ai-sooty-nine.vercel.app",
    publicUrl: env.RUNNER_PUBLIC_URL || "",
    ratePerMinute: Number(env.RUNNER_RATE) || 120,
    concurrency: Number(env.RUNNER_CONCURRENCY) || 3,
    sandbox: {
      /* "docker" on a VM (setup.sh); "local" in the PC version's own WSL
         distro, which is the sandbox itself (runner/pc/) */
      kind: env.RUNNER_SANDBOX === "local" ? "local" : "docker",
      workspace: env.RUNNER_WORKSPACE || "/workspace",
      image: env.RUNNER_IMAGE || "lumina-runner-sandbox:1",
      cpus: env.RUNNER_CPUS || "1",
      memory: env.RUNNER_MEMORY || "2g",
      pids: Number(env.RUNNER_PIDS) || 256,
      disk: env.RUNNER_DISK || "",
      network: env.RUNNER_NETWORK === "none" ? "none" : "bridge",
      maxUsers: Number(env.RUNNER_MAX_USERS) || 5,
      maxTimeoutSec: Math.min(Number(env.RUNNER_MAX_TIMEOUT) || 300, 1800)
    }
  };
}

function createRunner(cfg, deps) {
  deps = deps || {};
  const auth = deps.auth || createAuth({ supabaseUrl: cfg.supabaseUrl, supabaseAnonKey: cfg.supabaseAnonKey, allow: cfg.allow });
  const sandbox = deps.sandbox || (cfg.sandbox.kind === "local" ? createLocalSandbox(cfg.sandbox) : createSandbox(cfg.sandbox));
  const origins = String(cfg.origins || "").split(/[\s,]+/).filter(Boolean);
  const perUser = createLimiter(cfg.ratePerMinute || 120, 60 * 1000);
  const badAuth = createLimiter(20, 60 * 1000);        /* failed sign-ins per IP */
  const running = createGate(cfg.concurrency || 3);   /* commands at once per user */
  const desktop = deps.desktop || createDesktop();

  function cors(req, res) {
    const o = req.headers.origin;
    if (o && origins.indexOf(o) >= 0) {
      res.setHeader("Access-Control-Allow-Origin", o);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Max-Age", "600");
    }
  }

  function send(res, status, body, headers) {
    const data = JSON.stringify(body);
    res.writeHead(status, Object.assign({ "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, headers || {}));
    res.end(data);
  }

  function readBody(req) {
    return new Promise(function (resolve, reject) {
      let size = 0;
      const chunks = [];
      req.on("data", function (c) {
        size += c.length;
        if (size > MAX_BODY) { reject(Object.assign(new Error("Request too large"), { status: 413 })); req.destroy(); return; }
        chunks.push(c);
      });
      req.on("end", function () {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
        catch (e) { reject(Object.assign(new Error("Body must be JSON"), { status: 400 })); }
      });
      req.on("error", reject);
    });
  }

  function clientIp(req) {
    /* behind Caddy on the same VM, the real address is in X-Forwarded-For */
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const direct = req.socket.remoteAddress || "";
    return (direct === "127.0.0.1" || direct === "::1" || direct === "::ffff:127.0.0.1") && fwd ? fwd : direct;
  }

  function validId(id) { return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id); }

  /* the address apps reach this runner at (Caddy in front gives https) */
  function publicBase(req) {
    if (cfg.publicUrl) return String(cfg.publicUrl).replace(/\/+$/, "");
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https");
    return proto + "://" + host;
  }

  /* the viewer page and noVNC, from this runner only */
  function serveStatic(req, res, url) {
    let file = null;
    if (url.pathname === "/desktop") file = path.join(PUBLIC, "desktop.html");
    else if (/^\/desktop\.(js|css)$/.test(url.pathname)) file = path.join(PUBLIC, url.pathname.slice(1));
    else if (/^\/novnc\/(core|vendor)\/[A-Za-z0-9_./-]+\.js$/.test(url.pathname) && url.pathname.indexOf("..") < 0) {
      file = path.join(NOVNC, url.pathname.slice("/novnc/".length));
      if (file.indexOf(NOVNC + path.sep) !== 0) file = null;
    }
    if (!file) return false;
    let data;
    try { data = fs.readFileSync(file); }
    catch (e) {
      send(res, 404, { error: url.pathname.indexOf("/novnc/") === 0 ? "noVNC isn't installed on this VM (run setup.sh again)." : "Not found" });
      return true;
    }
    const frameFrom = origins.join(" ");
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
      "Cache-Control": file.indexOf(NOVNC) === 0 ? "public, max-age=86400" : "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; connect-src 'self' " + publicBase(req).replace(/^http/, "ws") + "; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-ancestors 'self' " + frameFrom + "; base-uri 'none'; form-action 'none'"
    });
    res.end(data);
    return true;
  }

  async function handle(req, res) {
    cors(req, res);
    const url = new URL(req.url, "http://runner");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, version: VERSION });
    if (req.method === "GET" && serveStatic(req, res, url)) return;
    if (url.pathname.indexOf("/v1/") !== 0) return send(res, 404, { error: "Not found" });

    const ip = clientIp(req);
    if (badAuth.over(ip)) return send(res, 429, { error: "Too many failed sign-ins. Wait a minute." }, { "Retry-After": String(badAuth.retryAfter(ip)) });
    const a = await auth.check(req.headers.authorization);
    if (a.status !== 200) {
      if (a.status === 401 || a.status === 403) badAuth.take(ip);
      return send(res, a.status, { error: a.error });
    }
    const uid = a.user.id;
    if (!perUser.take(uid)) return send(res, 429, { error: "Too many requests. Wait a moment." }, { "Retry-After": String(perUser.retryAfter(uid)) });

    if (req.method === "GET" && url.pathname === "/v1/info") {
      return send(res, 200, {
        ok: true, version: VERSION, platform: "linux", shell: "bash", cwd: WORKSPACE, tools: TOOLS,
        network: cfg.sandbox.network, screen: true, host: cfg.sandbox.kind === "local" ? "pc" : "vm", control: desktop.controlled(uid),
        limits: { cpus: cfg.sandbox.cpus, memory: cfg.sandbox.memory, disk: cfg.sandbox.disk || null, maxTimeoutSec: cfg.sandbox.maxTimeoutSec }
      });
    }
    if (req.method === "GET" && url.pathname === "/v1/control") return send(res, 200, { ok: true, held: desktop.controlled(uid) });
    if (req.method !== "POST") return send(res, 405, { error: "Use POST" });

    let body;
    try { body = await readBody(req); }
    catch (e) { return send(res, e.status || 400, { error: e.message }); }

    if (url.pathname === "/v1/describe") return send(res, 200, describe(body.call));

    if (url.pathname === "/v1/cancel") {
      if (!validId(body.id)) return send(res, 400, { error: "Bad id" });
      return send(res, 200, { ok: await sandbox.cancel(uid + ":" + body.id) });
    }

    if (url.pathname === "/v1/reset") {
      desktop.endUser(uid);
      await sandbox.reset(uid);
      return send(res, 200, { ok: true });
    }

    if (url.pathname === "/v1/desktop") {
      try {
        const size = await sandbox.startDesktop(uid);
        const id = desktop.create(uid);
        return send(res, 200, { ok: true, url: publicBase(req) + "/desktop#s=" + id, width: size.width, height: size.height, control: desktop.controlled(uid) });
      } catch (e) {
        return send(res, e.status || 500, { error: String(e.message || e) });
      }
    }

    if (url.pathname === "/v1/run" && desktop.controlled(uid)) {
      return send(res, 409, { ok: false, control: true, error: "You have control of your VM's screen. Lumina waits until you hand it back.", output: "The user has taken control of the VM's screen. Wait for them to hand it back." });
    }

    if (url.pathname === "/v1/run") {
      const call = body.call;
      if (!call || typeof call.name !== "string") return send(res, 400, { error: "Missing call" });
      if (TOOLS.indexOf(call.name) < 0) return send(res, 200, { ok: false, output: "Unknown tool: " + call.name + ". This VM has: " + TOOLS.join(", ") + "." });
      const args = call.args && typeof call.args === "object" ? call.args : {};
      if (call.name === "bash" && !validId(body.id)) return send(res, 400, { error: "bash needs an id (letters, digits, - and _)" });
      if (!running.enter(uid)) return send(res, 429, { error: "You already have " + cfg.concurrency + " commands running. Wait for one to finish." });
      try {
        let r;
        if (call.name === "bash") {
          let cwd = null;
          if (args.cwd) cwd = path.posix.resolve(WORKSPACE, String(args.cwd));
          r = await sandbox.exec(uid, uid + ":" + body.id, String(args.command || ""), args.timeout, cwd);
        } else if (call.name === "computer") {
          desktop.agentAction(uid, args);
          r = await sandbox.computer(uid, args);
          desktop.agentDone(uid, r && r.ok);
        } else if (FILE_TOOLS[call.name]) {
          r = await sandbox.file(uid, { name: call.name, args: args });
        }
        return send(res, 200, r);
      } catch (e) {
        return send(res, e.status || 500, { ok: false, error: String(e.message || e), output: String(e.message || e) });
      } finally {
        running.leave(uid);
      }
    }
    return send(res, 404, { error: "Not found" });
  }

  const server = http.createServer(function (req, res) {
    handle(req, res).catch(function (e) {
      try { send(res, 500, { error: "Runner error: " + (e && e.message || e) }); } catch (e2) { /* closed */ }
    });
  });
  server.requestTimeout = (cfg.sandbox.maxTimeoutSec + 60) * 1000;
  server.headersTimeout = 30000;

  /* ---------------- the live screen (WebSockets) ---------------- */

  function sameSite(req) {
    const o = String(req.headers.origin || "");
    if (!o) return true;                       /* not a browser */
    return o === publicBase(req) || origins.indexOf(o) >= 0;
  }

  server.on("upgrade", function (req, socket, head) {
    socket.on("error", function () { /* closed */ });
    const url = new URL(req.url, "http://runner");
    const kind = url.pathname === "/v1/desktop/vnc" ? "vnc" : url.pathname === "/v1/desktop/events" ? "events" : null;
    if (!kind) return ws.reject(socket, 404, "Not Found");
    const ip = clientIp(req);
    if (badAuth.over(ip)) return ws.reject(socket, 429, "Too Many Requests");
    if (!sameSite(req)) { badAuth.take(ip); return ws.reject(socket, 403, "Forbidden"); }
    const uid = desktop.use(url.searchParams.get("s"));
    if (!uid) { badAuth.take(ip); return ws.reject(socket, 401, "Unauthorized", { error: "This screen link expired. Open the screen again from Lumina." }); }
    if (desktop.socketCount(uid) >= desktop.MAX_SOCKETS) return ws.reject(socket, 429, "Too Many Requests");
    const mode = url.searchParams.get("mode") === "control" ? "control" : "watch";

    if (kind === "events") {
      const w = ws.accept(req, socket, head, { maxMessage: 4096 });
      if (!w) return;
      desktop.eventsOpened(uid, w);
      w.on("close", function () { desktop.eventsClosed(uid, w); });
      return;
    }

    const w = ws.accept(req, socket, head, { protocols: ["binary"] });
    if (!w) return;
    desktop.screenOpened(uid, w, mode);
    let child = null;
    let ended = false;
    function end(code, why) {
      if (ended) return;
      ended = true;
      desktop.screenClosed(uid, w);
      if (child) { try { child.kill("SIGKILL"); } catch (e) { /* gone */ } }
      w.close(code || 1000, why || "");
    }
    w.on("close", function () { end(); });
    const early = [];
    w.on("message", function (m) {
      if (typeof m === "string") return;       /* VNC is binary */
      if (child) child.stdin.write(m); else if (early.length < 64) early.push(m);
    });
    sandbox.vnc(uid, mode === "control" ? 5901 : 5900).then(function (c) {
      if (ended) { try { c.kill("SIGKILL"); } catch (e) { /* gone */ } return; }
      child = c;
      c.stdout.on("data", function (d) {
        if (!w.send(d)) { c.stdout.pause(); w.once("drain", function () { c.stdout.resume(); }); }
      });
      c.on("error", function () { end(1011, "The screen isn't reachable"); });
      c.on("close", function () { end(1011, "The screen closed"); });
      c.stdin.on("error", function () { /* closed */ });
      early.splice(0).forEach(function (m) { c.stdin.write(m); });
    }).catch(function (e) { end(1011, String(e.message || e).slice(0, 100)); });
  });

  /* keep watched workspaces awake and the sockets alive */
  const beat = setInterval(function () {
    desktop.users().forEach(function (uid) { sandbox.keepAlive(uid); });
    desktop.ping();
  }, 60 * 1000);
  beat.unref();
  server.on("close", function () { clearInterval(beat); });

  return { server: server, describe: describe, sandbox: sandbox, desktop: desktop };
}

module.exports = { createRunner: createRunner, configFromEnv: configFromEnv, describe: describe, TOOLS: TOOLS };

if (require.main === module) {
  const cfg = configFromEnv(process.env);
  const r = createRunner(cfg);
  setInterval(function () { r.sandbox.reap().catch(function () { /* next round */ }); }, 5 * 60 * 1000).unref();
  r.server.listen(cfg.port, cfg.host, function () {
    const n = String(cfg.allow).split(/[\s,]+/).filter(Boolean).length;
    console.log("[lumina-runner] " + VERSION + " on http://" + cfg.host + ":" + cfg.port +
      " · " + (n ? n + " allowed account" + (n === 1 ? "" : "s") : "NO ONE allowed yet (set LUMINA_RUNNER_ALLOW)") +
      " · " + (cfg.sandbox.kind === "local" ? "PC sandbox (this WSL distro)" : "Docker sandbox") + " " + cfg.sandbox.cpus + " CPU, " + cfg.sandbox.memory + (cfg.sandbox.disk ? ", " + cfg.sandbox.disk + " disk" : ", no disk cap") +
      ", network " + cfg.sandbox.network);
  });
}
