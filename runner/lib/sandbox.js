/* Lumina runner — one Docker container per user.
   The container is the user's computer: their files live in /workspace
   inside it (the container's own disk, no folder of the VM is mounted),
   and commands run there as an unprivileged user with CPU, memory,
   process and disk limits. Idle containers are stopped, not deleted, so
   files stay until the user resets the workspace.                      */
"use strict";

const { spawn } = require("child_process");
const crypto = require("crypto");

const MAX_OUT = 30000;

function cap(s, n) {
  s = String(s == null ? "" : s);
  n = n || MAX_OUT;
  if (s.length <= n) return s;
  const head = s.slice(0, Math.floor(n * 0.6));
  const tail = s.slice(-Math.floor(n * 0.35));
  return head + "\n\n… [" + (s.length - head.length - tail.length) + " characters cut] …\n\n" + tail;
}

/* run docker with argv (never through a shell); resolves { code, out, err } */
function docker(args, opts) {
  opts = opts || {};
  return new Promise(function (resolve) {
    const child = spawn(opts.bin || "docker", args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    let killed = false;
    const timer = opts.timeoutMs ? setTimeout(function () { killed = true; child.kill("SIGKILL"); }, opts.timeoutMs) : null;
    child.stdout.on("data", function (d) {
      out += d.toString("utf8");
      if (opts.maxOut && out.length > opts.maxOut * 4) out = cap(out, opts.maxOut * 2);
    });
    child.stderr.on("data", function (d) {
      if (opts.mergeErr) { out += d.toString("utf8"); if (opts.maxOut && out.length > opts.maxOut * 4) out = cap(out, opts.maxOut * 2); }
      else if (err.length < 20000) err += d.toString("utf8");
    });
    child.on("error", function (e) { if (timer) clearTimeout(timer); resolve({ code: -1, out: out, err: String(e.message), killed: killed }); });
    child.on("close", function (code) { if (timer) clearTimeout(timer); resolve({ code: code, out: out, err: err, killed: killed }); });
    if (opts.stdin != null) child.stdin.end(opts.stdin); else child.stdin.end();
  });
}

function createSandbox(cfg) {
  cfg = Object.assign({
    image: "lumina-runner-sandbox:1",
    cpus: "1",
    memory: "2g",
    pids: 256,
    disk: "",              /* e.g. "10G"; needs Docker on XFS with pquota (setup.sh does this) */
    network: "bridge",     /* "none" cuts the sandbox off the internet */
    maxUsers: 5,
    idleMs: 30 * 60 * 1000,
    maxTimeoutSec: 300,
    bin: "docker"
  }, cfg || {});

  const lastUsed = new Map();   /* container name -> ms */
  const jobs = new Map();       /* job id -> { name, child } */
  const starting = new Map();   /* name -> promise */

  function nameFor(userId) {
    return "lumina-u-" + crypto.createHash("sha256").update(String(userId)).digest("hex").slice(0, 16);
  }

  async function exists(name) {
    const r = await docker(["inspect", "-f", "{{.State.Running}}", name], { bin: cfg.bin, timeoutMs: 15000 });
    if (r.code !== 0) return null;
    return r.out.trim() === "true";
  }

  async function countUsers() {
    const r = await docker(["ps", "-a", "--filter", "label=lumina.runner=1", "--format", "{{.Names}}"], { bin: cfg.bin, timeoutMs: 15000 });
    return r.code === 0 ? r.out.split("\n").filter(Boolean).length : 0;
  }

  async function ensure(userId) {
    const name = nameFor(userId);
    if (starting.has(name)) return starting.get(name);
    const p = (async function () {
      const state = await exists(name);
      if (state === true) return name;
      if (state === false) {
        const r = await docker(["start", name], { bin: cfg.bin, timeoutMs: 60000 });
        if (r.code !== 0) throw new Error("Could not start your sandbox: " + (r.err || r.out).trim().slice(0, 300));
        return name;
      }
      if (await countUsers() >= cfg.maxUsers) throw Object.assign(new Error("This VM already has " + cfg.maxUsers + " workspaces, its limit."), { status: 503 });
      const args = [
        "run", "-d", "--name", name,
        "--label", "lumina.runner=1",
        "--hostname", "lumina",
        "--init",
        "--cpus", String(cfg.cpus),
        "--memory", String(cfg.memory), "--memory-swap", String(cfg.memory),
        "--pids-limit", String(cfg.pids),
        "--shm-size", "256m",            /* Chromium on the VM's screen */
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--network", cfg.network,
        "--log-driver", "none",
        "--restart", "no"
      ];
      if (cfg.disk) args.push("--storage-opt", "size=" + cfg.disk);
      args.push(cfg.image);
      const r = await docker(args, { bin: cfg.bin, timeoutMs: 120000 });
      if (r.code !== 0) throw new Error("Could not create your sandbox: " + (r.err || r.out).trim().slice(0, 400));
      return name;
    })();
    starting.set(name, p);
    try { return await p; } finally { starting.delete(name); }
  }

  function touch(name) { lastUsed.set(name, Date.now()); }

  /* one file tool, run by tool.js in the container */
  async function file(userId, call) {
    const name = await ensure(userId);
    touch(name);
    const r = await docker(["exec", "-i", name, "node", "/opt/lumina/tool.js"], {
      bin: cfg.bin, stdin: JSON.stringify({ name: call.name, args: call.args || {} }), timeoutMs: 60000
    });
    touch(name);
    if (r.killed) return { ok: false, output: "The file tool took too long and was stopped." };
    try { return JSON.parse(r.out); }
    catch (e) { return { ok: false, output: "Sandbox error: " + (r.err || r.out || "no output").trim().slice(0, 500) }; }
  }

  /* a shell command in the container; killed after timeoutSec */
  async function exec(userId, id, command, timeoutSec, cwd) {
    const name = await ensure(userId);
    touch(name);
    const sec = Math.min(Math.max(Number(timeoutSec) || 120, 1), cfg.maxTimeoutSec);
    const dir = cwd ? String(cwd) : "/workspace";
    /* setsid: the command gets its own process group, so cancel can kill
       it and everything it started. The pid file is how cancel finds it. */
    const script = 'echo $$ > /tmp/.lumina-jobs/"$1"; cd "$2" 2>/dev/null || { echo "No such folder: $2"; exit 1; }; exec timeout -k 5 "$3" bash -lc "$4"';
    const job = { name: name, cancelled: false };
    jobs.set(id, job);
    const started = Date.now();
    const r = await docker(["exec", "-i", name, "setsid", "-w", "sh", "-c", script, "sh", id, dir, String(sec), String(command)], {
      bin: cfg.bin, mergeErr: true, maxOut: MAX_OUT, timeoutMs: (sec + 15) * 1000
    });
    jobs.delete(id);
    touch(name);
    docker(["exec", name, "rm", "-f", "/tmp/.lumina-jobs/" + id], { bin: cfg.bin, timeoutMs: 15000 });
    let text = cap(r.out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/^setsid: child \d+ did not exit normally.*\n?/m, ""));
    /* timeout(1) exits 124, or 137 when it had to KILL after the grace period */
    const timedOut = !job.cancelled && (r.killed || r.code === 124 || (r.code === 137 && Date.now() - started >= sec * 1000));
    if (timedOut) text += "\n[timed out after " + sec + "s]";
    else if (job.cancelled) text += "\n[stopped]";
    else if (r.code === 137) text += "\n[killed: out of memory or process limit]";
    return {
      ok: r.code === 0, exitCode: r.code, output: text || "(no output)",
      summary: r.code === 0 ? "Done" : timedOut ? "Timed out" : job.cancelled ? "Stopped" : "Exit code " + r.code
    };
  }

  /* the VM's screen: start it if needed (desktop.sh is idempotent) */
  async function startDesktop(userId) {
    const name = await ensure(userId);
    touch(name);
    const r = await docker(["exec", name, "sh", "/opt/lumina/desktop.sh"], { bin: cfg.bin, mergeErr: true, timeoutMs: 45000 });
    if (r.code !== 0) throw new Error("The VM's screen didn't start: " + r.out.trim().slice(0, 300));
    const m = /ok (\d+)x(\d+)/.exec(r.out);
    return { width: m ? Number(m[1]) : 1280, height: m ? Number(m[2]) : 800 };
  }

  /* one mouse, keyboard or screenshot action (computer.js in the container) */
  async function computer(userId, args) {
    const name = await ensure(userId);
    touch(name);
    const r = await docker(["exec", "-i", name, "node", "/opt/lumina/computer.js"], {
      bin: cfg.bin, stdin: JSON.stringify(args || {}), timeoutMs: 60000
    });
    touch(name);
    if (r.killed) return { ok: false, output: "The screen action took too long and was stopped." };
    try { return JSON.parse(r.out); }
    catch (e) { return { ok: false, output: "Sandbox error: " + (r.err || r.out || "no output").trim().slice(0, 500) }; }
  }

  /* a byte pipe to one of the screen's VNC servers inside the container
     (5900 watch, 5901 control); returns the child process */
  async function vnc(userId, port) {
    const name = await ensure(userId);
    touch(name);
    return spawn(cfg.bin, ["exec", "-i", name, "socat", "-", "TCP:127.0.0.1:" + Number(port)], { stdio: ["pipe", "pipe", "ignore"] });
  }

  /* someone is watching: don't stop the container as idle */
  function keepAlive(userId) { touch(nameFor(userId)); }

  async function cancel(id) {
    const job = jobs.get(id);
    if (!job) return false;
    job.cancelled = true;
    await docker(["exec", job.name, "sh", "-c", 'p=$(cat /tmp/.lumina-jobs/"$1" 2>/dev/null) && kill -KILL -"$p"', "sh", id], { bin: cfg.bin, timeoutMs: 15000 });
    return true;
  }

  async function reset(userId) {
    const name = nameFor(userId);
    await docker(["rm", "-f", name], { bin: cfg.bin, timeoutMs: 60000 });
    lastUsed.delete(name);
  }

  /* stop containers nobody used for idleMs (files stay) */
  async function reap(now) {
    now = now || Date.now();
    const stopped = [];
    for (const [name, t] of lastUsed) {
      if (now - t < cfg.idleMs) continue;
      const busy = Array.from(jobs.values()).some(function (j) { return j.name === name; });
      if (busy) continue;
      await docker(["stop", "-t", "5", name], { bin: cfg.bin, timeoutMs: 30000 });
      lastUsed.delete(name);
      stopped.push(name);
    }
    return stopped;
  }

  return {
    nameFor: nameFor, ensure: ensure, file: file, exec: exec, cancel: cancel, reset: reset, reap: reap,
    startDesktop: startDesktop, computer: computer, vnc: vnc, keepAlive: keepAlive, config: cfg
  };
}

module.exports = { createSandbox: createSandbox, cap: cap };
