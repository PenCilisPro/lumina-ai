/* Lumina runner — the PC version's sandbox: no Docker.
   On a Windows PC the runner lives in its own small WSL distro ("lumina",
   Alpine Linux, runner/pc/). That distro is the sandbox: it can't see
   Windows' drives (automount is off) or start Windows programs (interop is
   off), and commands run in it as the unprivileged "lumina" user, inside a
   cgroup with memory, CPU and process limits when the kernel has one.

   The user's files live in /workspace, a fixed-size disk image mounted by
   runner/pc/start.sh, so a full workspace stops at its size and can never
   grow the PC's disk. One account only: a PC has one owner, so the first
   allowed account to use it claims it and any other gets a refusal.

   Same interface as lib/sandbox.js (the Docker one), so server.js doesn't
   care which it gets.                                                    */
"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const { cap } = require("./sandbox");

const MAX_OUT = 30000;

function run(argv, opts) {
  opts = opts || {};
  return new Promise(function (resolve) {
    const child = spawn(argv[0], argv.slice(1), { stdio: ["pipe", "pipe", "pipe"], env: opts.env, cwd: opts.cwd });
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

function createLocalSandbox(cfg) {
  cfg = Object.assign({
    workspace: "/workspace",
    asUser: "/opt/lumina/run-as.sh",   /* joins the cgroup, then su-exec lumina */
    tools: "/opt/lumina",
    ownerFile: "/var/lib/lumina/owner",
    idleMs: 30 * 60 * 1000,
    maxTimeoutSec: 300,
    cpus: "1", memory: "2g", disk: "", network: "bridge"
  }, cfg || {});

  const jobs = new Map();     /* job id -> { cancelled } */
  let lastUsed = 0;
  let owner = null;
  try { owner = fs.readFileSync(cfg.ownerFile, "utf8").trim() || null; } catch (e) { owner = null; }

  const env = {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    HOME: cfg.workspace,
    LUMINA_WORKSPACE: cfg.workspace,
    LUMINA_CODE: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
    PAGER: "cat",
    LANG: "C.UTF-8",
    TMPDIR: "/tmp"
  };

  /* the PC has one owner: the first allowed account claims it */
  function ensure(userId) {
    const uid = String(userId);
    if (!owner) {
      owner = uid;
      try { fs.mkdirSync(require("path").dirname(cfg.ownerFile), { recursive: true }); fs.writeFileSync(cfg.ownerFile, uid + "\n"); } catch (e) { /* kept in memory */ }
    }
    if (owner !== uid) {
      return Promise.reject(Object.assign(new Error("This PC's runner belongs to another Lumina account."), { status: 403 }));
    }
    lastUsed = Date.now();
    return Promise.resolve("local");
  }

  function asUser(args) { return [cfg.asUser].concat(args); }

  async function jsonTool(script, payload, timeoutMs) {
    const r = await run(asUser(["node", cfg.tools + "/" + script]), { env: env, cwd: cfg.workspace, stdin: JSON.stringify(payload), timeoutMs: timeoutMs });
    lastUsed = Date.now();
    if (r.killed) return { ok: false, output: "That took too long and was stopped." };
    try { return JSON.parse(r.out); }
    catch (e) { return { ok: false, output: "Sandbox error: " + (r.err || r.out || "no output").trim().slice(0, 500) }; }
  }

  async function file(userId, call) {
    await ensure(userId);
    return jsonTool("tool.js", { name: call.name, args: call.args || {} }, 60000);
  }

  async function exec(userId, id, command, timeoutSec, cwd) {
    await ensure(userId);
    const sec = Math.min(Math.max(Number(timeoutSec) || 120, 1), cfg.maxTimeoutSec);
    const dir = cwd ? String(cwd) : cfg.workspace;
    const pidName = String(id).replace(/[^A-Za-z0-9_.-]/g, "_");
    /* same script as the Docker sandbox: own process group, pid file for cancel */
    const script = 'mkdir -p /tmp/.lumina-jobs; echo $$ > /tmp/.lumina-jobs/"$1"; cd "$2" 2>/dev/null || { echo "No such folder: $2"; exit 1; }; exec timeout -k 5 "$3" bash -lc "$4"';
    const job = { cancelled: false, pidName: pidName };
    jobs.set(id, job);
    const started = Date.now();
    const r = await run(asUser(["setsid", "-w", "sh", "-c", script, "sh", pidName, dir, String(sec), String(command)]), {
      env: env, cwd: cfg.workspace, mergeErr: true, maxOut: MAX_OUT, timeoutMs: (sec + 15) * 1000
    });
    jobs.delete(id);
    lastUsed = Date.now();
    try { fs.unlinkSync("/tmp/.lumina-jobs/" + pidName); } catch (e) { /* gone */ }
    let text = cap(r.out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/^setsid: child \d+ did not exit normally.*\n?/m, ""));
    const timedOut = !job.cancelled && (r.killed || r.code === 124 || (r.code === 137 && Date.now() - started >= sec * 1000));
    if (timedOut) text += "\n[timed out after " + sec + "s]";
    else if (job.cancelled) text += "\n[stopped]";
    else if (r.code === 137) text += "\n[killed: out of memory or process limit]";
    if (/No space left on device/.test(text)) text += "\n[your workspace is full: delete files, or reset it in Lumina]";
    return {
      ok: r.code === 0, exitCode: r.code, output: text || "(no output)",
      summary: r.code === 0 ? "Done" : timedOut ? "Timed out" : job.cancelled ? "Stopped" : "Exit code " + r.code
    };
  }

  async function cancel(id) {
    const job = jobs.get(id);
    if (!job) return false;
    job.cancelled = true;
    try {
      const pid = Number(fs.readFileSync("/tmp/.lumina-jobs/" + job.pidName, "utf8").trim());
      if (pid > 1) process.kill(-pid, "SIGKILL");
    } catch (e) { /* already gone */ }
    return true;
  }

  async function startDesktop(userId) {
    await ensure(userId);
    const r = await run(asUser(["sh", cfg.tools + "/desktop.sh"]), { env: env, cwd: cfg.workspace, mergeErr: true, timeoutMs: 45000 });
    if (r.code !== 0) throw new Error("The screen didn't start: " + r.out.trim().slice(0, 300));
    const m = /ok (\d+)x(\d+)/.exec(r.out);
    return { width: m ? Number(m[1]) : 1280, height: m ? Number(m[2]) : 800 };
  }

  async function computer(userId, args) {
    await ensure(userId);
    return jsonTool("computer.js", args || {}, 60000);
  }

  /* the screen's VNC servers listen on 127.0.0.1 only. On a PC that is
     reachable from Windows and its other WSL distros, which is no new
     exposure: anything there can already open this distro as root with
     wsl.exe. Nothing outside the PC can reach it; the tunnel carries only
     the runner's port, which checks the owner's sign-in. */
  async function vnc(userId, port) {
    await ensure(userId);
    return spawn("socat", ["-", "TCP4:127.0.0.1:" + Number(port)], { stdio: ["pipe", "pipe", "ignore"] });
  }

  function keepAlive() { lastUsed = Date.now(); }

  /* stop everything the user runs (frees memory; files stay) */
  function stopAll() {
    return run(["pkill", "-KILL", "-u", "lumina"], { timeoutMs: 15000 });
  }

  async function reset(userId) {
    await ensure(userId);
    await stopAll();
    await run(["find", cfg.workspace, "-mindepth", "1", "-maxdepth", "1", "!", "-name", "lost+found", "-exec", "rm", "-rf", "{}", "+"], { timeoutMs: 120000 });
  }

  /* idle: close the screen and anything left running, to give the PC its
     memory back; the files stay */
  async function reap(now) {
    now = now || Date.now();
    if (!lastUsed || jobs.size || now - lastUsed < cfg.idleMs) return [];
    await stopAll();
    lastUsed = 0;
    return ["local"];
  }

  return {
    nameFor: function () { return "local"; },
    ensure: ensure, file: file, exec: exec, cancel: cancel, reset: reset, reap: reap,
    startDesktop: startDesktop, computer: computer, vnc: vnc, keepAlive: keepAlive, config: cfg
  };
}

module.exports = { createLocalSandbox: createLocalSandbox };
