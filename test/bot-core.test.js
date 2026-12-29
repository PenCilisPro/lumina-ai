/* Lumina Bot's rules (js/bot-core.js) and its clock (js/bot-store.js):
   older saves carried over, the markers replies end with, what the model is
   told, group turns, to-dos, the daily check-in, reminders and alarms.
   Run: node --test test/bot-core.test.js                                 */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const src = function (f) { return fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8"); };

function load(saved, extra) {
  const disk = Object.assign({}, saved);
  const window = { addEventListener: function () { /* no other tabs */ } };
  const ctx = vm.createContext(Object.assign({ window: window, navigator: {}, console: console, setTimeout: setTimeout, setInterval: setInterval, Intl: Intl, Date: Date,
    localStorage: { getItem: function (k) { return k in disk ? disk[k] : null; }, setItem: function (k, v) { disk[k] = String(v); } } }, extra));
  window.LM = ctx.LM = {};
  vm.runInContext(src("bot-core.js"), ctx);
  return { LM: ctx.LM, C: ctx.LM.botCore, ctx: ctx, disk: disk };
}
const C = load().C;
const same = function (a, b, m) { assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, m); };
const at = function (y, mo, d, h, mi) { return new Date(y, mo - 1, d, h || 0, mi || 0).getTime(); };
const NOW = at(2026, 12, 22, 14, 0); /* a Tuesday */

/* ---------- older versions' bots ---------- */

test("bots from the old desktop version keep their chats, photo and words", function () {
  const old = { activeId: "b1", bots: [
    { id: "s", name: "Lumina Bot", persona: "", color: "#8b5cf6", shape: "50%", pfp: null, messages: [] },
    { id: "b1", name: "Coach Sam", persona: "Tough love.", color: "#10b981", shape: "30%", pfp: "data:image/jpeg;base64,xx", messages: [{ id: "m", role: "user", content: "hi", createdAt: 5 }], createdAt: 1, updatedAt: 5 }] };
  const s = C.migrate(JSON.parse(JSON.stringify(old)));
  same(s.bots.map(function (b) { return b.name; }), ["Lumi", "Nova", "Sage", "Volt", "Coach Sam"]);
  const sam = s.bots[4];
  same([sam.persona, sam.pfp, sam.color, sam.shape, sam.messages], [old.bots[1].persona, old.bots[1].pfp, "#10b981", "30%", old.bots[1].messages]);
  assert.strictEqual(sam.look, 3, "the closest gradient to its old colour");
  assert.strictEqual(s.activeId, "lumi");
  /* and again on the next start: nothing doubles, your pick stays */
  s.activeId = "b1";
  const again = C.migrate(JSON.parse(JSON.stringify(s)));
  assert.strictEqual(again.bots.length, 5);
  assert.strictEqual(again.activeId, "b1");
});

test("a starter bot you did use is kept", function () {
  const s = C.migrate({ bots: [{ id: "s", name: "Lumina Bot", persona: "", messages: [{ id: "m", role: "user", content: "hey" }] }] });
  assert.ok(s.bots.some(function (b) { return b.name === "Lumina Bot" && b.messages.length === 1; }));
});

test("a broken or empty save still starts", function () {
  [null, 7, {}, { bots: "x" }, { bots: [null, { name: "no id" }], groups: [{}] }].forEach(function (v) {
    const s = C.migrate(v);
    assert.strictEqual(s.bots.length, 4);
    same(s.groups, []);
  });
});

/* ---------- markers ---------- */

test("markers become actions and never show", function () {
  const r = C.parseActions("On it.\n[[todo: Call mum | 2026-12-23 18:00]]\n[[done: gym]]\n[[react: 😂]]", NOW);
  assert.strictEqual(r.text, "On it.");
  same(r.actions, [{ kind: "todo", title: "Call mum", due: at(2026, 12, 23, 18), allDay: false }, { kind: "done", title: "gym" }, { kind: "react", emoji: "😂" }]);
});

test("events, alarms and timers are only proposed", function () {
  const a = C.parseActions("[[event: Dinner | 2026-12-23 19:00]][[event: Trip | 2026-12-24]][[alarm: 06:30 | Run]][[timer: 2,5 | Eggs]]", NOW).actions;
  assert.ok(a.every(function (x) { return x.kind === "propose" && x.p.status === "pending"; }));
  assert.strictEqual(a[0].p.end, at(2026, 12, 23, 20), "an hour by default");
  assert.strictEqual(a[1].p.allDay, true);
  assert.strictEqual(a[2].p.start, at(2026, 12, 23, 6, 30), "06:30 has passed today");
  assert.strictEqual(a[3].p.seconds, 150);
});

test("nonsense markers do nothing", function () {
  same(C.parseActions("[[event: X | soon]][[todo: ]][[timer: -3]][[alarm: 26:99]][[react: lol]][[todo2: x]]", NOW).actions, []);
  assert.strictEqual(C.parseActions("[[todo: Pay | 2026-02-31]]", NOW).actions[0].due, null, "no such day: kept without a date");
  same(C.parseActions("sure [[vm: rm -rf /]] [[shortcut: x]]", NOW), { text: "sure", actions: [] });
});

test("a marker still arriving is hidden too", function () {
  ["Done.\n[[to", "Done.\n[[todo: Buy", "Done.\n["].forEach(function (s) { assert.strictEqual(C.visible(s), "Done."); });
  assert.strictEqual(C.visible("arr[0] = 1"), "arr[0] = 1");
});

test("stock assistant phrases are cut, the answer stays", function () {
  assert.strictEqual(C.tidy("Great question! It's Bangkok. Let me know if you need anything else!"), "It's Bangkok.");
  assert.strictEqual(C.tidy("Yes — at six."), "Yes, at six.");
  assert.strictEqual(C.tidy("Certainly!"), "Certainly!", "never tidied down to nothing");
  assert.strictEqual(C.tidy("ok\n[[done: a — b]]"), "ok\n[[done: a — b]]");
});

/* ---------- what the model is told ---------- */

test("the prompt: in character, but honest about being an AI", function () {
  const p = C.systemPrompt({ id: "lumi", name: "Lumi" }, { now: NOW, todos: [] });
  assert.match(p, /You are Lumi/);
  assert.match(p, /never claim to be human/);
  assert.match(p, /Tuesday 2026-12-22 14:00/);
  assert.match(p, /Their list is empty/);
  assert.doesNotMatch(p, /iPhone/);
  assert.match(C.systemPrompt({ id: "x", name: "Coach Sam", persona: "Tough love." }, {}), /Tough love\./);
});

test("the prompt lists what's open and what's late", function () {
  const p = C.systemPrompt({ id: "nova", name: "Nova" }, { now: NOW, canReact: false, todos: [
    C.todo.make("Invoice", at(2026, 12, 21, 17), false, false), Object.assign(C.todo.make("Gym"), { done: true, doneAt: NOW - 1000 })] });
  assert.match(p, /- Invoice \(due Mon 2026-12-21 17:00, overdue\)/);
  assert.match(p, /Finished today: Gym/);
  assert.match(p, /don't react this time/);
});

test("only things that change, or an ask to look, search the web", function () {
  ["whats the latest iphone", "is sonnet 5.6 out", "ราคาทองวันนี้", "look it up for me", "best phones 2027"].forEach(function (s) { assert.ok(C.needsWebSearch(s, NOW), s); });
  ["im so tired", "help me plan my day", "hi", "ฝันดีนะ"].forEach(function (s) { assert.ok(!C.needsWebSearch(s, NOW), s); });
  assert.ok(C.needsConnectors("check my inbox", []));
  assert.ok(C.needsConnectors("anything new in Notion?", ["Notion"]));
  assert.ok(!C.needsConnectors("tell me a joke", ["Notion"]));
});

/* ---------- groups ---------- */

const CREW = [{ id: "nova", name: "Nova" }, { id: "sage", name: "Sage" }, { id: "volt", name: "Volt" }];
const user = function (s) { return { role: "user", content: s }; };
const from = function (id, s) { return { role: "assistant", speaker: id, content: s }; };

test("everyone answers once, the one you named first, only the ones you tagged", function () {
  const ids = function (r) { return r.queue.map(function (c) { return c.id; }); };
  same(ids(C.roundQueue([user("hi all")], CREW)), ["nova", "sage", "volt"]);
  same(ids(C.roundQueue([user("volt, thoughts?")], CREW)), ["volt", "nova", "sage"]);
  same(ids(C.roundQueue([user("@Sage and @nova?")], CREW)), ["sage", "nova"]);
  same(ids(C.roundQueue([user("hi"), from("nova", "yo")], CREW)), ["sage", "volt"]);
  same(ids(C.roundQueue([user("mail nova@Novartis.com")], CREW)), ["nova", "sage", "volt"], "an address is no tag");
});

test("a tag in the first of several messages in a row still counts", function () {
  const ids = function (r) { return r.queue.map(function (c) { return c.id; }); };
  same(ids(C.roundQueue([user("@Sage you there?"), user("pizza or ramen")], CREW)), ["sage"]);
  same(ids(C.roundQueue([user("volt?"), user("hello")], CREW)), ["volt", "nova", "sage"]);
  same(ids(C.roundQueue([user("@Sage hi"), from("sage", "yo"), user("everyone?")], CREW)), ["nova", "sage", "volt"], "an answered one is done with");
});

/* ---------- several messages in a row ---------- */

test("the answer waits for a pause, longer while the next message is being typed, never for long", function () {
  const left = function (o) { return C.pauseLeft(Object.assign({ first: NOW, last: NOW, typed: 0, now: NOW }, o)); };
  assert.ok(left({}) > 500 && left({}) <= 1500, "a short pause after Send");
  assert.strictEqual(left({ now: NOW + 1500 }), 0);
  assert.ok(left({ now: NOW + 1500, last: NOW + 1400 }) > 0, "a second message starts the pause again");
  assert.ok(left({ now: NOW + 3000, draft: true, typed: NOW + 2900 }) > 0, "still typing");
  assert.strictEqual(left({ now: NOW + 6000, draft: true, typed: NOW + 2900 }), 0, "words left in the box don't hold it up");
  assert.strictEqual(left({ now: NOW + 12000, draft: true, typed: NOW + 11999 }), 0, "not for ever");
  assert.strictEqual(left({ hidden: true }), 0, "leaving the page sends it now");
  assert.strictEqual(left({ now: NOW, first: NOW, last: NOW - 9000 }), 0, "one that waited through a reply goes straight on");
});

test("messages in a row become one turn, files and all, and are found as one question", function () {
  const file = function (n) { return { id: n }; };
  const turns = [{ role: "user", content: "hey", attachments: [file("a")] }, { role: "user", content: "", attachments: [file("b")] }, { role: "user", content: "look" }, { role: "assistant", content: "nice" }, { role: "user", content: "right?" }];
  same(C.joinTurns(turns), [{ role: "user", content: "hey\n\nlook", attachments: [file("a"), file("b")] }, { role: "assistant", content: "nice" }, { role: "user", content: "right?" }]);
  assert.strictEqual(turns[0].content, "hey", "the chat itself isn't changed");
  same(C.unanswered([user("old"), from("lumi", "yo"), user("one"), user("two")]).map(function (m) { return m.content; }), ["one", "two"]);
  same(C.unanswered([user("old"), from("lumi", "yo")]), []);
});

test("closed before it was answered: your message goes out on the next start", function () {
  same(C.settle([{ role: "user", content: "a", queued: "next" }, { role: "user", content: "b", open: true }, { role: "user", content: "c" }]),
    [{ role: "user", content: "a", held: true }, { role: "user", content: "b", held: true }, { role: "user", content: "c" }]);
});

test("a group turn alternates roles and names the others", function () {
  const r = C.groupRequest(CREW[1], { members: CREW, group: { name: "Crew" }, you: "Alex", now: NOW, history: [user("hi"), from("nova", "yo"), from("sage", "hello"), from("volt", "HEY"), user("pizza?"), from("nova", "yes")] });
  same(r.turns.map(function (t) { return [t.role, t.content]; }), [["user", "[Alex]: hi\n\n[Nova]: yo"], ["assistant", "hello"], ["user", "[Volt]: HEY\n\n[Alex]: pizza?\n\n[Nova]: yes"]]);
  assert.match(r.system, /Reply only as Sage/);
  assert.strictEqual(C.groupVisible("[Sage]: calm down [[react: 🔥]]", "Sage"), "calm down");
});

/* ---------- to-dos and calendar ---------- */

test("to-dos sort into overdue, today, upcoming and anytime", function () {
  const t = function (n, due, allDay) { return C.todo.make(n, due, allDay); };
  const b = C.todo.buckets([t("later", at(2026, 12, 25, 9)), t("late", at(2026, 12, 22, 13)), t("today all day", at(2026, 12, 22), true), t("any"), t("tonight", at(2026, 12, 22, 20))], NOW);
  same([b.overdue, b.today, b.upcoming, b.anytime].map(function (l) { return l.map(function (x) { return x.title; }); }), [["late"], ["today all day", "tonight"], ["later"], ["any"]]);
  assert.strictEqual(C.todo.match(b.open, "Tonight").title, "tonight");
  assert.strictEqual(C.todo.match(b.open, "zzz"), null);
  assert.strictEqual(C.todo.remindAt(C.todo.make("x", at(2026, 12, 23), true, true)), at(2026, 12, 23, 9));
});

test("a calendar file can't be broken out of by a title", function () {
  const f = C.ics({ id: "a/../b", kind: "event", title: "Lunch; with, Mai\nEND:VCALENDAR", start: at(2026, 12, 23, 12), end: at(2026, 12, 23, 13) }, NOW);
  assert.match(f, /SUMMARY:Lunch\\; with\\, Mai\\nEND:VCALENDAR\r\n/);
  assert.strictEqual(f.split("\r\nEND:VCALENDAR\r\n").length, 2);
  assert.match(C.ics({ id: "x", title: "Trip", allDay: true, start: at(2026, 12, 31) }, NOW), /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/);
});

/* ---------- the daily check-in ---------- */

test("the check-in comes once, near its time, and knows when to stay quiet", function () {
  const due = function (o) { return C.checkInDue(Object.assign({ on: true, minutes: 540, now: at(2026, 12, 22, 9, 5), state: { since: 1 } }, o)); };
  same(due({}), { slot: at(2026, 12, 22, 9), act: "write" });
  assert.strictEqual(due({ on: false }), null);
  assert.strictEqual(due({ state: { since: 1, slot: at(2026, 12, 22, 9) } }), null, "once");
  assert.strictEqual(due({ state: { since: at(2026, 12, 22, 9, 1) } }), null, "not for a time before it was turned on");
  assert.strictEqual(due({ now: at(2026, 12, 22, 15) }).why, "late");
  assert.strictEqual(due({ lastUserAt: at(2026, 12, 22, 8) }).why, "chatted");
  assert.strictEqual(due({ state: { since: 1, unanswered: 3 } }).why, "paused");
  assert.strictEqual(C.cleanCheckIn("SKIP"), "");
  assert.strictEqual(C.cleanCheckIn("\"Did the invoice go out?\" [[todo: x]]"), "Did the invoice go out?");
});

/* ---------- the clock ---------- */

function store(prefs) {
  const x = load({}, {});
  x.LM.storage = { getSettings: function () { return { bot: Object.assign({ checkIn: "off", checkInMinutes: 540, model: "m" }, prefs) }; } };
  vm.runInContext(src("bot-store.js"), x.ctx);
  x.S = x.LM.botStore;
  x.S.load();
  return x;
}

test("a reminder fires once, again when you move it, never when it's done", function () {
  const S = store().S, got = [];
  const o = { onRemind: function (l) { got.push(l.map(function (x) { return x.title; }).join()); }, onAlarm: function () { /* none */ } };
  const a = S.todos.add("Call", NOW, false, true), b = S.todos.add("Gym", NOW, false, true);
  S.todos.add("No bell", NOW, false, false);
  S.todos.toggle(b.id);
  S.tick(o, NOW - 1); S.tick(o, NOW); S.tick(o, NOW + 5000);
  same(got, ["Call"]);
  S.todos.update(a.id, { title: "Call", due: NOW + 60000, allDay: false, remind: true });
  S.tick(o, NOW + 60000);
  same(got, ["Call", "Call"]);
});

test("an alarm rings once, and says so when it's long past", function () {
  const S = store().S, got = [];
  const o = { onRemind: function () { /* none */ }, onAlarm: function (a, late) { got.push([a.title, late]); } };
  S.alarms.add({ id: "1", kind: "alarm", title: "Run", start: NOW });
  S.alarms.add({ id: "2", kind: "alarm", title: "Old", start: NOW - 3600000 });
  S.tick(o, NOW); S.tick(o, NOW + 5000);
  same(got, [["Run", false], ["Old", true]]);
  same(S.alarms.all(), []);
});

test("a check-in that can't be sent now is tried again, one that was isn't", async function () {
  const x = store({ checkIn: "on" }), S = x.S;
  let n = 0, answer = "retry";
  const o = { onRemind: function () { /* none */ }, onAlarm: function () { /* none */ }, onCheckIn: function () { n++; return Promise.resolve(answer); } };
  S.data.checkin.since = 1;
  S.tick(o, at(2026, 12, 22, 9, 1));
  await new Promise(setImmediate);
  assert.strictEqual(n, 1);
  assert.ok(!S.data.checkin.slot, "still owed");
  answer = "sent";
  const y = store({ checkIn: "on" }).S;
  y.data.checkin.since = 1;
  y.tick(o, at(2026, 12, 22, 9, 1));
  await new Promise(setImmediate);
  same([y.data.checkin.slot, y.data.checkin.why, y.data.checkin.unanswered], [at(2026, 12, 22, 9), "sent", 1]);
});

test("deleting a companion takes it out of groups, and a group of one goes", function () {
  const S = store().S;
  const add = function (id) { S.data.bots.push({ id: id, name: id, messages: [] }); };
  add("a"); add("b");
  S.data.groups.push({ id: "g1", name: "two", members: ["a", "b"], messages: [] }, { id: "g2", name: "three", members: ["a", "b", "lumi"], messages: [] });
  S.setActive("a");
  S.removeThread(S.companion("a"));
  same(S.data.groups.map(function (g) { return [g.id, g.members]; }), [["g2", ["b", "lumi"]]]);
  assert.strictEqual(S.active().id, "lumi");
});

test("every new bot file is served by both servers and kept offline", function () {
  const read = function (f) { return fs.readFileSync(path.join(__dirname, "..", f), "utf8"); };
  const page = read("index.html"), lists = [read("server/server.js"), read("rust/lumina-server/src/static_routes.rs"), read("sw.js")];
  const files = fs.readdirSync(path.join(__dirname, "..", "js")).filter(function (f) { return /^bot.*\.js$/.test(f); }).map(function (f) { return "js/" + f; }).concat(["css/bot.css", "css/bot-pages.css"]);
  files.forEach(function (f) {
    lists.forEach(function (l, i) { assert.ok(l.indexOf('"/' + f + '"') >= 0, f + " missing in list " + i); });
    if (f !== "js/bot-emoji.js") assert.ok(page.indexOf('"' + f + '"') >= 0, f + " missing in index.html"); /* emoji load on demand */
  });
});

/* ---------- the thinking slider ---------- */

test("the thinking slider sets typed chats; calls and the check-in stay quick", function () {
  ["light", "medium", "high", "xhigh", "ultra"].forEach(function (k) {
    assert.strictEqual(C.effortFor(k, {}), k);
    assert.strictEqual(C.effortFor(k, { voice: true }), "light");
    assert.strictEqual(C.effortFor(k, { daily: true }), "light");
  });
});
