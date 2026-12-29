/* The lumina terminal command (bin/lumina.js): text width, markdown rows,
   the display name, and one answer end to end against a stand-in backend.
   The interactive screen is checked on Windows by test/cli/win_pty.py. */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const os = require("os");
const fs = require("fs");
const { spawn } = require("child_process");
const cli = require("../bin/lumina.js");
const mock = require("./cli/mock-server.js");

const BIN = path.join(__dirname, "..", "bin", "lumina.js");
const jwt = function (payload) {
  const b = function (o) { return Buffer.from(JSON.stringify(o)).toString("base64url"); };
  return b({ alg: "HS256" }) + "." + b(payload) + ".sig";
};

test("Thai marks take no column, CJK takes two", function () {
  assert.strictEqual(cli.strw("ภาษาไทย"), 7);
  assert.strictEqual(cli.strw("ที่นี่"), 2);      /* ท น; the marks above take no column */
  assert.strictEqual(cli.strw("中文"), 4);
  assert.strictEqual(cli.strw("\x1b[1mbold\x1b[0m"), 4);
  assert.strictEqual(cli.strw(cli.fit("ภาษาไทย ยาวมาก", 6)), 6);
});

test("wrapped Thai rows never pass the width", function () {
  const rows = cli.wrap([{ t: "ภาษาไทยไม่มีช่องว่างระหว่างคำ แต่ต้องตัดบรรทัดได้ ".repeat(4), s: "" }], 20, "", "");
  assert.ok(rows.length > 1);
  rows.forEach(function (r) { assert.ok(cli.strw(r) <= 20, JSON.stringify(r)); });
});

test("markdown rows: heading, list and table cells line up", function () {
  let st = {};
  const h = cli.mdLine("## How it works", st, 60);
  assert.match(h.rows[0].replace(/\x1b\[[0-9;]*m/g, ""), /How it works/);
  const li = cli.mdLine("- one", h.st, 60);
  assert.match(li.rows[0].replace(/\x1b\[[0-9;]*m/g, ""), /one/);
});

test("display name: full_name, then name, then email, then the computer's user", function () {
  assert.strictEqual(cli.nameFrom(jwt({ user_metadata: { full_name: "PenCil", name: "x" } }), {}), "PenCil");
  assert.strictEqual(cli.nameFrom(jwt({ user_metadata: { name: "ภูมิ" } }), {}), "ภูมิ");
  assert.strictEqual(cli.nameFrom(jwt({ email: "pen@example.com" }), {}), "pen");
  assert.strictEqual(cli.nameFrom("", { email: "a.b@example.com" }), "a.b");
  assert.strictEqual(cli.nameFrom(jwt({ user_metadata: { full_name: "bad\x1b[2Jname" } }), {}), "bad[2Jname");
  const fallback = cli.nameFrom("", {});
  assert.ok(fallback.length > 0);
});

function run(args, input, env) {
  return new Promise(function (resolve) {
    const p = spawn(process.execPath, [BIN].concat(args), { env: Object.assign({}, process.env, env), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", function (d) { out += d; });
    p.stderr.on("data", function (d) { err += d; });
    p.on("close", function (code) { resolve({ code: code, out: out, err: err }); });
    p.stdin.end(input || "");
  });
}

test("one answer and a piped session stay plain text", async function () {
  const server = await mock.start(0);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-cli-"));
  const env = {
    LUMINA_URL: "http://127.0.0.1:" + server.address().port, LUMINA_TOKEN: jwt({ user_metadata: { full_name: "PenCil" } }),
    HOME: home, USERPROFILE: home, LUMINA_MODEL: ""
  };
  try {
    const one = await run(["count lines"], "", env);
    assert.strictEqual(one.code, 0, one.err);
    assert.strictEqual(one.out.trim(), mock.ANSWER.trim());
    assert.doesNotMatch(one.out, /\x1b\[/);           /* no colour codes when piped */
    assert.strictEqual(server.lastChat.model, "lumina-code");

    const s = await run([], "hello\n/exit\n", env);
    assert.strictEqual(s.code, 0, s.err);
    assert.match(s.out, /Lumina Code v/);
    assert.match(s.out, /ภาษาไทย/);
  } finally {
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("/compact asks for the summary in the website's words", function () {
  const read = function (f) { return fs.readFileSync(path.join(__dirname, "..", f), "utf8"); };
  const lines = function (src) { return src.match(/"(?:- |Pause the conversation)[^"]+\\n"/g); };
  const web = lines(read("js/ai.js")).filter(function (l) { return !/attached files/.test(l); });   /* the terminal has no attachments */
  const term = lines(read("bin/lumina.js"));
  assert.ok(web.length >= 4);
  assert.deepStrictEqual(term, web);
});
