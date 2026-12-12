/* Access rules for images saved to the account (the lumina_images table
   and the lumina-images Storage bucket in
   supabase/migrations/20261212010000_lumina_images.sql), checked on a real
   throwaway Postgres with stand-ins for Supabase's auth and storage
   schemas. Skipped when no Postgres server binaries are installed. As
   root, set LUMINA_PG_RUNAS=postgres (Postgres refuses to run as root). */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MIGRATION = path.join(__dirname, "..", "supabase", "migrations", "20261212010000_lumina_images.sql");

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
  const lines = r.stdout.split("\n").filter(function (l) { return l !== ""; });
  return who && who !== "anon" ? lines.slice(1) : lines;
}

function fails(fn, re) {
  assert.throws(fn, function (e) { return e.sqlError && (!re || re.test(e.message)); });
}

test("saved images access rules", { skip: skip }, async function (t) {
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

  /* stand-ins for Supabase: auth.users, auth.uid(), the API roles, and
     the parts of the storage schema the migration uses */
  sql([
    "create schema auth;",
    "create table auth.users (id uuid primary key);",
    "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub', '')::uuid $$;",
    "create role authenticated nologin; create role anon nologin;",
    "grant usage on schema auth to authenticated, anon; grant usage on schema public to authenticated, anon;",
    "insert into auth.users values ('" + A + "'), ('" + B + "');",
    "create schema storage;",
    "create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);",
    "create table storage.objects (id bigserial primary key, bucket_id text references storage.buckets (id), name text not null, owner uuid default auth.uid(), unique (bucket_id, name));",
    "create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;",
    "alter table storage.objects enable row level security;",
    "grant usage on schema storage to authenticated, anon;",
    "grant select, insert, update, delete on storage.objects to authenticated, anon;",
    "grant usage, select on sequence storage.objects_id_seq to authenticated, anon;"
  ].join("\n"));
  const mig = fs.readFileSync(MIGRATION, "utf8");
  sql(mig);
  sql(mig);   /* safe to run twice */

  await t.test("the bucket is private and takes images only", function () {
    assert.deepEqual(sql("select public, file_size_limit, array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'lumina-images';"),
      ["f|10485760|image/png,image/jpeg,image/webp"]);
  });

  await t.test("each user sees and changes only their own image rows", function () {
    sql("insert into lumina_images (id, prompt, path, created_at) values ('img1', 'a fox', '" + A + "/img1.png', 1);", A);
    sql("insert into lumina_images (id, prompt, path, created_at) values ('img2', 'a boat', '" + B + "/img2.png', 2);", B);
    assert.deepEqual(sql("select id from lumina_images order by id;", A), ["img1"]);
    assert.deepEqual(sql("select id from lumina_images order by id;", B), ["img2"]);
    fails(function () { sql("insert into lumina_images (user_id, id, path, created_at) values ('" + B + "', 'x', 'x', 1);", A); }, /row-level security/);
    assert.deepEqual(sql("update lumina_images set deleted = true where id = 'img1' returning id;", B), []);
    assert.deepEqual(sql("delete from lumina_images where id = 'img1' returning id;", B), []);
    fails(function () { sql("update lumina_images set user_id = '" + B + "' where id = 'img1';", A); }, /row-level security/);
    assert.deepEqual(sql("update lumina_images set deleted = true where id = 'img1' returning deleted;", A), ["t"]);
  });

  await t.test("files only go in, and come out of, your own folder", function () {
    sql("insert into storage.objects (bucket_id, name) values ('lumina-images', '" + A + "/img1.png');", A);
    fails(function () { sql("insert into storage.objects (bucket_id, name) values ('lumina-images', '" + B + "/sneaky.png');", A); }, /row-level security/);
    fails(function () { sql("insert into storage.objects (bucket_id, name) values ('lumina-images', 'img.png');", A); }, /row-level security/);
    assert.deepEqual(sql("select count(*) from storage.objects;", B), ["0"]);
    assert.deepEqual(sql("select count(*) from storage.objects;", A), ["1"]);
    assert.deepEqual(sql("delete from storage.objects where name like '" + A + "/%' returning name;", B), []);
    assert.deepEqual(sql("delete from storage.objects where name = '" + A + "/img1.png' returning name;", A), [A + "/img1.png"]);
  });

  await t.test("signed-out callers see nothing", function () {
    fails(function () { sql("select count(*) from lumina_images;", "anon"); }, /permission denied/);
    assert.deepEqual(sql("select count(*) from storage.objects where bucket_id = 'lumina-images';", "anon"), ["0"]);
  });
});
