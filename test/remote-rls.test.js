/* Access rules for Lumina Code in the background (the relay tables in
   supabase/migrations/20261212000000_lumina_remote.sql), checked on a real
   throwaway Postgres with a stand-in for Supabase's auth schema.
   Skipped when no Postgres server binaries are installed. As root, set
   LUMINA_PG_RUNAS=postgres (Postgres refuses to run as root).          */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MIGRATION = path.join(__dirname, "..", "supabase", "migrations", "20261212000000_lumina_remote.sql");

function findBin() {
  const dirs = (process.env.PATH || "").split(path.delimiter);
  try { fs.readdirSync("/usr/lib/postgresql").sort().reverse().forEach(function (v) { dirs.push("/usr/lib/postgresql/" + v + "/bin"); }); } catch (e) { /* none */ }
  return dirs.find(function (d) { return d && fs.existsSync(path.join(d, "initdb")) && fs.existsSync(path.join(d, "pg_ctl")); }) || null;
}

const BIN = findBin();
const RUNAS = process.env.LUMINA_PG_RUNAS || "";
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
const skip = process.platform === "win32" ? "uses a Unix socket for its throwaway Postgres" : !BIN ? "no Postgres binaries" : (isRoot && !RUNAS ? "running as root (set LUMINA_PG_RUNAS=postgres)" : false);

function sh(cmd, args, opts) {
  const full = RUNAS ? ["runuser", ["-u", RUNAS, "--", cmd].concat(args)] : [cmd, args];
  return spawnSync(full[0], full[1], Object.assign({ encoding: "utf8" }, opts || {}));
}

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

let dir, port, psqlBin;

function sql(text, who) {
  const pre = who === undefined ? "" :
    who === "anon" ? "set role anon;" :
    "set role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"" + who + "\",\"role\":\"authenticated\"}', false);";
  const r = sh(psqlBin, ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-h", dir, "-p", String(port), "-U", "postgres", "-d", "postgres", "-c", pre + text]);
  if (r.status !== 0) {
    const e = new Error((r.stderr || "").trim());
    e.sqlError = true;
    throw e;
  }
  /* the set_config result comes first */
  const lines = r.stdout.split("\n").filter(function (l) { return l !== ""; });
  return who && who !== "anon" ? lines.slice(1) : lines;
}

function fails(fn, re) {
  assert.throws(fn, function (e) { return e.sqlError && (!re || re.test(e.message)); });
}

test("relay access rules", { skip: skip }, async function (t) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-pg-"));
  if (RUNAS) spawnSync("chown", ["-R", RUNAS, dir]);
  port = 20000 + Math.floor(Math.random() * 20000);
  psqlBin = fs.existsSync(path.join(BIN, "psql")) ? path.join(BIN, "psql") : "psql";
  const data = path.join(dir, "data");
  let r = sh(path.join(BIN, "initdb"), ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8"]);
  assert.equal(r.status, 0, r.stderr);
  r = sh(path.join(BIN, "pg_ctl"), ["-D", data, "-l", path.join(dir, "log"), "-w", "-o", "-p " + port + " -k " + dir + " -c listen_addresses=''", "start"]);
  assert.equal(r.status, 0, r.stderr + fs.readFileSync(path.join(dir, "log"), "utf8"));
  t.after(function () {
    sh(path.join(BIN, "pg_ctl"), ["-D", data, "-m", "immediate", "stop"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /* a stand-in for Supabase: auth.users, auth.uid() from the JWT claims, the two API roles */
  sql([
    "create schema auth;",
    "create table auth.users (id uuid primary key);",
    "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub', '')::uuid $$;",
    "create role authenticated nologin; create role anon nologin;",
    "grant usage on schema auth to authenticated, anon; grant usage on schema public to authenticated, anon;",
    "insert into auth.users values ('" + A + "'), ('" + B + "');"
  ].join("\n"));
  const mig = fs.readFileSync(MIGRATION, "utf8");
  sql(mig);
  sql(mig);   /* safe to run twice */

  /* A's computer */
  const devA = sql("insert into lumina_devices (name, kind, platform, folders) values ('Desk', 'desktop', 'win32', '[{\"id\":\"f1\",\"name\":\"site\",\"path\":\"C:\\\\dev\\\\site\"}]') returning id;", A)[0];
  const devB = sql("insert into lumina_devices (name, kind) values ('Laptop', 'cli') returning id;", B)[0];
  assert.match(devA, /^[0-9a-f-]{36}$/);

  await t.test("each user sees only their own devices", function () {
    assert.deepEqual(sql("select name from lumina_devices order by name;", A), ["Desk"]);
    assert.deepEqual(sql("select name from lumina_devices order by name;", B), ["Laptop"]);
  });

  await t.test("a device can't be registered for someone else or handed over", function () {
    fails(function () { sql("insert into lumina_devices (user_id, name, kind) values ('" + B + "', 'x', 'cli');", A); }, /row-level security/);
    assert.deepEqual(sql("update lumina_devices set user_id = '" + B + "' where id = '" + devA + "' returning id;", B), []);
    fails(function () { sql("update lumina_devices set user_id = '" + B + "' where id = '" + devA + "';", A); });
  });

  await t.test("signed-out callers see nothing", function () {
    fails(function () { sql("select count(*) from lumina_devices;", "anon"); }, /permission denied/);
    fails(function () { sql("select count(*) from lumina_remote_events;", "anon"); }, /permission denied/);
  });

  let taskA;
  await t.test("work goes only to your own device, and always starts queued", function () {
    taskA = sql("insert into lumina_remote_tasks (device_id, folder_id, prompt, status) values ('" + devA + "', 'f1', 'fix the build', 'done') returning id;", A)[0];
    assert.deepEqual(sql("select status from lumina_remote_tasks where id = '" + taskA + "';", A), ["queued"]);
    fails(function () { sql("insert into lumina_remote_tasks (device_id, folder_id, prompt) values ('" + devA + "', 'f1', 'rm -rf');", B); }, /row-level security/);
    fails(function () { sql("insert into lumina_remote_tasks (user_id, device_id, folder_id, prompt) values ('" + A + "', '" + devA + "', 'f1', 'x');", B); }, /row-level security/);
    assert.deepEqual(sql("select count(*) from lumina_remote_tasks;", B), ["0"]);
  });

  await t.test("a follow-up can only continue your own task on the same device", function () {
    const taskB = sql("insert into lumina_remote_tasks (device_id, folder_id, prompt) values ('" + devB + "', 'f9', 'hello') returning id;", B)[0];
    fails(function () { sql("insert into lumina_remote_tasks (device_id, parent_id, folder_id, prompt) values ('" + devA + "', '" + taskB + "', 'f1', 'more');", A); }, /row-level security/);
    const devA2 = sql("insert into lumina_devices (name, kind) values ('Second', 'cli') returning id;", A)[0];
    fails(function () { sql("insert into lumina_remote_tasks (device_id, parent_id, folder_id, prompt) values ('" + devA2 + "', '" + taskA + "', 'f1', 'more');", A); }, /row-level security/);
    const ok = sql("insert into lumina_remote_tasks (device_id, parent_id, folder_id, prompt) values ('" + devA + "', '" + taskA + "', 'f1', 'and the tests') returning id;", A);
    assert.equal(ok.length, 1);
  });

  await t.test("a sent task can't be moved to another device, folder or prompt", function () {
    fails(function () { sql("update lumina_remote_tasks set folder_id = 'f2' where id = '" + taskA + "';", A); }, /only status/);
    fails(function () { sql("update lumina_remote_tasks set prompt = 'other' where id = '" + taskA + "';", A); }, /only status/);
    assert.deepEqual(sql("update lumina_remote_tasks set status = 'stopped' where id = '" + taskA + "' returning id;", B), []);
    assert.deepEqual(sql("update lumina_remote_tasks set status = 'running' where id = '" + taskA + "' and status = 'queued' returning status;", A), ["running"]);
  });

  await t.test("events: only on your own tasks, read only by you, never edited", function () {
    sql("insert into lumina_remote_events (task_id, kind, data) values ('" + taskA + "', 'ask', '{\"askId\":\"q1\"}');", A);
    fails(function () { sql("insert into lumina_remote_events (task_id, kind, data) values ('" + taskA + "', 'answer', '{\"askId\":\"q1\",\"choice\":\"allow\"}');", B); }, /row-level security/);
    assert.deepEqual(sql("select count(*) from lumina_remote_events;", B), ["0"]);
    assert.deepEqual(sql("select kind from lumina_remote_events;", A), ["ask"]);
    fails(function () { sql("update lumina_remote_events set data = '{}';", A); }, /permission denied/);
    fails(function () { sql("insert into lumina_remote_events (task_id, kind) values ('" + taskA + "', 'shell');", A); }, /check constraint/);
  });

  await t.test("the poll marks only your own device online and returns only its queued work", function () {
    sql("update lumina_devices set last_seen = now() - interval '1 hour';");
    const q2 = sql("insert into lumina_remote_tasks (device_id, folder_id, prompt) values ('" + devA + "', 'f1', 'next') returning id;", A)[0];
    assert.deepEqual(sql("select id from lumina_device_poll('" + devA + "');", B), []);
    assert.deepEqual(sql("select (now() - last_seen) > interval '5 minutes' from lumina_devices where id = '" + devA + "';"), ["t"]);
    const got = sql("select id from lumina_device_poll('" + devA + "');", A);
    assert.ok(got.indexOf(q2) >= 0);
    assert.ok(got.indexOf(taskA) < 0);    /* already running */
    assert.deepEqual(sql("select (now() - last_seen) < interval '1 minute' from lumina_devices where id = '" + devA + "';"), ["t"]);
  });

  await t.test("a computer that stopped accepting work gets none", function () {
    sql("update lumina_devices set accepting = false where id = '" + devA + "';", A);
    fails(function () { sql("insert into lumina_remote_tasks (device_id, folder_id, prompt) values ('" + devA + "', 'f1', 'x');", A); }, /row-level security/);
  });

  await t.test("removing a device removes its tasks and events", function () {
    sql("delete from lumina_devices where id = '" + devA + "';", A);
    assert.deepEqual(sql("select count(*) from lumina_remote_events;", A), ["0"]);
  });
});
