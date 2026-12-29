/* A throwaway Postgres with a stand-in for Supabase (auth.users, auth.uid(),
   the API roles) and for its REST rpc endpoint, for tests that need the real
   SQL. Not a test file itself. As root, set LUMINA_PG_RUNAS=postgres.   */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, execFile } = require("child_process");

function findBin() {
  const dirs = (process.env.PATH || "").split(path.delimiter);
  try { fs.readdirSync("/usr/lib/postgresql").sort().reverse().forEach(function (v) { dirs.push("/usr/lib/postgresql/" + v + "/bin"); }); } catch (e) { /* none */ }
  return dirs.find(function (d) { return d && fs.existsSync(path.join(d, "initdb")) && fs.existsSync(path.join(d, "pg_ctl")); }) || null;
}

const BIN = findBin();
const RUNAS = process.env.LUMINA_PG_RUNAS || "";
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
const skip = process.platform === "win32" ? "uses a Unix socket for its throwaway Postgres" : !BIN ? "no Postgres binaries"
  : (isRoot && !RUNAS ? "running as root (set LUMINA_PG_RUNAS=postgres)" : false);

function argv(cmd, args) { return RUNAS ? ["runuser", ["-u", RUNAS, "--", cmd].concat(args)] : [cmd, args]; }
function sh(cmd, args, input) { const a = argv(cmd, args); return spawnSync(a[0], a[1], { encoding: "utf8", input: input }); }

function lit(v) { return v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'"; }

/* t: the test context (cleans up after itself) */
function start(t, migrations, users) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-pg-"));
  if (RUNAS) spawnSync("chown", ["-R", RUNAS, dir]);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const psql = fs.existsSync(path.join(BIN, "psql")) ? path.join(BIN, "psql") : "psql";
  const data = path.join(dir, "data");
  let r = sh(path.join(BIN, "initdb"), ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8", "--no-sync"]);
  if (r.status !== 0) throw new Error(r.stderr);
  r = sh(path.join(BIN, "pg_ctl"), ["-D", data, "-l", path.join(dir, "log"), "-w", "-o", "-p " + port + " -k " + dir + " -c listen_addresses='' -c fsync=off", "start"]);
  if (r.status !== 0) throw new Error(r.stderr);
  t.after(function () {
    sh(path.join(BIN, "pg_ctl"), ["-D", data, "-m", "immediate", "stop"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-h", dir, "-p", String(port), "-U", "postgres", "-d", "postgres"];

  /* who: undefined = the database owner, "service", "anon", or a user id */
  function pre(who) {
    if (who === undefined) return "";
    if (who === "service") return "set role service_role;";
    if (who === "anon") return "set role anon;";
    return "set role authenticated; set request.jwt.claims = '{\"sub\":\"" + who + "\",\"role\":\"authenticated\"}';";
  }
  function sql(text, who) {
    const x = sh(psql, base, pre(who) + text);
    if (x.status !== 0) { const e = new Error((x.stderr || "").trim()); e.sqlError = true; throw e; }
    return x.stdout.split("\n").filter(function (l) { return l !== ""; });
  }
  /* what PostgREST does for POST /rest/v1/rpc/<fn>: named arguments in, JSON out */
  function rpc(fn, args, who) {
    const named = Object.keys(args || {}).map(function (k) {
      const v = args[k];
      return k + " := " + (v === null || v === undefined ? "null" : typeof v === "number" || typeof v === "boolean" ? String(v)
        : Array.isArray(v) ? "array[" + v.map(lit).join(",") + "]::uuid[]" : typeof v === "object" ? lit(JSON.stringify(v)) + "::jsonb" : lit(v));
    }).join(", ");
    const set = !!sql("select 1 from pg_proc where proname = " + lit(fn) + " and proretset").length;
    const q = set ? "select coalesce(json_agg(x), '[]') from public." + fn + "(" + named + ") x" : "select to_json(public." + fn + "(" + named + "))";
    return new Promise(function (resolve) {
      const a = argv(psql, base);
      const child = execFile(a[0], a[1], { encoding: "utf8", maxBuffer: 1 << 26 }, function (err, out, stderr) {
        if (err) resolve({ status: /does not exist/.test(stderr) ? 404 : 400, body: { message: stderr.trim() } });
        else { const s = out.trim(); resolve({ status: 200, body: s ? JSON.parse(s) : null }); }
      });
      child.stdin.end(pre(who) + q + ";");
    });
  }

  sql([
    "create schema auth;",
    "create table auth.users (id uuid primary key);",
    "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub', '')::uuid $$;",
    "create role authenticated nologin; create role anon nologin; create role service_role nologin bypassrls;",
    "grant usage on schema auth to authenticated, anon, service_role; grant usage on schema public to authenticated, anon, service_role;",
    /* Supabase gives the API roles everything on new tables; migrations must take it back */
    "alter default privileges in schema public grant all on tables to anon, authenticated, service_role;",
    "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;",
    "insert into auth.users values " + users.map(function (u) { return "('" + u + "')"; }).join(",") + ";"
  ].join("\n"));
  migrations.forEach(function (m) {
    const text = fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations", m), "utf8");
    sql(text);
    sql(text);   /* safe to run twice */
  });
  return { sql: sql, rpc: rpc };
}

module.exports = { start: start, skip: skip };
