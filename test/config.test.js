/* With no Supabase config the API must lock on Vercel, and only open up
   (as Ultra, no accounts) on a local dev server. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, serve } = require("./helpers");

const CONFIG = path.join(__dirname, "..", "js", "supabase-config.js");

/* load the server as if js/supabase-config.js were empty and no env was set */
function loadUnconfigured(env) {
  const read = fs.readFileSync;
  fs.readFileSync = function (p) {
    if (path.resolve(String(p)) === CONFIG) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return read.apply(fs, arguments);
  };
  const origError = console.error;
  console.error = function () {};
  try {
    return load(Object.assign({ SUPABASE_URL: undefined, SUPABASE_ANON_KEY: undefined }, env));
  } finally {
    fs.readFileSync = read;
    console.error = origError;
  }
}

const MSG = [{ role: "user", content: "hi" }];

test("on Vercel without Supabase: every chat is refused with 503", async function (t) {
  const env = loadUnconfigured({ VERCEL: "1" });
  assert.equal(env.shared.GATED, false);
  const req = await serve(t, env.handler("chat.js"));
  const r = await req("/api/chat", { body: { model: "lumina-eclipse", messages: MSG } });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.code, "server_config");
  assert.equal(env.mock.nvidiaCalls.length, 0);
});

test("LUMINA_REQUIRE_AUTH=1 locks a local server the same way", async function (t) {
  const env = loadUnconfigured({ LUMINA_REQUIRE_AUTH: "1" });
  const req = await serve(t, env.handler("chat.js"));
  const r = await req("/api/chat", { body: { model: "lumina-comet", messages: MSG } });
  assert.equal(r.status, 503);
});

test("a local dev server without Supabase runs open, untracked", async function (t) {
  const env = loadUnconfigured({});
  const req = await serve(t, env.handler("chat.js"));
  const r = await req("/api/chat", { body: { model: "lumina-eclipse", messages: MSG } });
  assert.equal(r.status, 200);
  assert.equal(env.mock.rpcCalls.length, 0, "no usage tracking without accounts");
  const u = await serve(t, env.handler("usage.js"));
  const body = await (await u("/api/usage", { method: "GET" })).json();
  assert.equal(body.plan, "ultra");
  assert.equal(body.local, true);
  assert.equal(body.limit, null);
});

test("the committed js/supabase-config.js turns accounts on", function () {
  /* the env vars are unset, so the URL and anon key come from the file */
  const env = load({ SUPABASE_URL: undefined, SUPABASE_ANON_KEY: undefined });
  assert.equal(env.shared.GATED, true);
  assert.match(env.shared.SUPA.url, /^https:\/\/[a-z0-9]+\.supabase\.co$/);
});
