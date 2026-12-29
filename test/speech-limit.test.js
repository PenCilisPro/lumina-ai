/* server/speech-limit.js: a person's day, the whole site's allowance, and two
   servers counting in the same place */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.LUMINA_VOICE_DIR = require("path").join(__dirname, "no-voice-model");
const L = require("../server/speech-limit");

const DAY = 86400000, NOON = Date.UTC(2026, 11, 25, 12);
function world(o) {
  const w = { now: NOON, used: 0, store: (o && o.store) || L.memory() };
  w.server = () => L.limiter(w.store, () => w.now, () => w.used);
  /* one line: allowed, made, done */
  w.say = async (s, who, speech, work) => { const r = await s.take(who, speech, work === undefined ? 0 : work); if (r.ok) { w.used += work || 0; r.done(); } return r; };
  return w;
}

test("a person has 10 minutes a day; the next person and the next day aren't touched by it", async () => {
  const w = world(), s = w.server();
  for (let i = 0; i < 60; i++) assert.equal((await w.say(s, "a", 10)).ok, true, "line " + i);
  const no = await w.say(s, "a", 10);
  assert.deepEqual([no.ok, no.scope, no.until], [false, "person", Date.UTC(2026, 11, 26)]);
  assert.equal((await w.say(s, "b", 10)).ok, true);
  assert.equal((await w.say(w.server(), "a", 10)).ok, false, "another server knows too");
  w.now = Date.UTC(2026, 11, 26) + 1;
  assert.equal((await w.say(s, "a", 10)).ok, true);
});

test("the site stops when its allowance is gone, and stays off until there is enough again", async () => {
  const w = world(), s = w.server();
  let made = 0;
  while ((await w.say(s, "p" + made, 13, 10)).ok) made++;
  assert.equal(made, 81);
  const no = await w.say(s, "someone", 1, 1);
  assert.equal(no.scope, "site");
  assert.ok(Math.abs(no.until - (NOON + L.SITE_BACK_S / L.SITE_DAY_S * DAY)) < 1000);
  w.now = no.until - 60000;
  assert.equal((await w.say(s, "someone", 1, 1)).ok, false, "not on and off at every line");
  w.now = no.until + 1;
  assert.equal((await w.say(s, "someone", 1, 1)).ok, true);
});

test("whatever anyone does, 30 days of speech stay within 2.5 of the 4 hours", async () => {
  const w = world(), s = w.server();
  for (let h = 0; h < 30 * 24; h++) {
    w.now = NOON + h * 3600000;
    for (let i = 0; i < 40; i++) if (!(await w.say(s, "p" + i, 13, 10)).ok) break;
  }
  assert.ok(w.used > 2.2 * 3600 && w.used < 2.51 * 3600, String(w.used / 3600));
});

test("the site is charged what the work really took, starting up included", async () => {
  const w = world(), s = w.server();
  const left = async () => JSON.parse((await w.store.get()).replace(/^\d+ /, "")).left;
  w.used = 3;                               /* the server started */
  const one = await s.take("a", 5, 4);
  assert.equal(await left(), L.SITE_MOST_S - 7);
  w.used += 6; one.done();                  /* it took 6, not 4 */
  const two = await s.take(null, 0, 1);
  assert.equal(await left(), L.SITE_MOST_S - 10);
  w.used += 0.5; two.done(); two.done();
  assert.equal((await s.take("a", 5, 0)).ok, true);
  assert.equal(await left(), L.SITE_MOST_S - 10, "too high a guess is made up for, never twice");
});

test("lines asked for at once, on several servers, are all counted", async () => {
  const w = world(), servers = [w.server(), w.server(), w.server()];
  const slow = w.store, order = { get: async () => { await new Promise((r) => setTimeout(r, 1)); return slow.get(); }, put: async (a, b) => { await new Promise((r) => setTimeout(r, 1)); return slow.put(a, b); } };
  const all = [0, 1, 2].map(() => L.limiter(order, () => w.now, () => 0));
  const got = await Promise.all(Array.from({ length: 30 }, (_, i) => all[i % 3].take("a", 30, 0)));
  assert.equal(got.filter((r) => r.ok).length, 20, "20 times 30 seconds and not one more");
  assert.equal(servers.length, 3);
});

test("no count, no speech: it isn't made unless it can be counted", async () => {
  const w = world({ store: { get: async () => { throw new Error("down"); }, put: async () => true } });
  await assert.rejects(w.server().take("a", 1, 1));
  await assert.rejects(world({ store: { get: async () => "something else", put: async () => true } }).server().take("a", 1, 1));
});

test("only a server that knows there's plenty starts before the count is written", async () => {
  const w = world(), s = w.server();
  assert.equal(s.plenty("a"), false);
  await w.say(s, "a", 10);
  assert.equal(s.plenty("a"), true);
  for (let i = 0; i < 55; i++) await w.say(s, "a", 10);
  assert.equal(s.plenty("a"), false);
  assert.equal(s.plenty("b"), true);
});

test("in the database it is one row, changed only from the version that was read, with nobody's id in it", async () => {
  const shared = require("../server/shared"), real = global.fetch, seen = [];
  let row = null;
  global.fetch = async (url, init) => {
    const u = new URL(url), m = init.method || "GET";
    seen.push(m);
    assert.equal(u.pathname, "/rest/v1/lumina_settings");
    let out = [];
    if (m === "GET") out = row === null ? [] : [{ value: row }];
    else if (m === "POST") { if (row === null) { row = JSON.parse(init.body)[0].value; out = [{}]; } }
    else { const like = u.searchParams.get("value"); assert.match(like, /^like\.\d+ \*$/); if (row.startsWith(like.slice(5, -1))) { row = JSON.parse(init.body).value; out = [{}]; } }
    return { ok: true, text: async () => JSON.stringify(out) };
  };
  try {
    const s = L.limiter(L.database, () => NOON, () => 0), t = L.limiter(L.database, () => NOON, () => 0);
    assert.equal((await s.take("user-1", 5, 1)).ok, true);
    assert.equal((await t.take("user-1", 5, 1)).ok, true);
    assert.equal((await s.take("user-1", 5, 1)).ok, true);      /* its copy is old: refused once, read again */
    assert.deepEqual(seen, ["GET", "POST", "GET", "PATCH", "PATCH", "GET", "PATCH"]);
    assert.match(row, /^3 \{/);
    assert.ok(!row.includes("user-1"));
    assert.deepEqual(Object.values(JSON.parse(row.slice(2)).people), [15]);
  } finally { global.fetch = real; }
  assert.ok(shared.SUPA.url);
});
