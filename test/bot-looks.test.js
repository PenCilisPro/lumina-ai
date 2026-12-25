/* What Lumina Bot's companions look like: the same shapes, faces and colours
   on the website, desktop and iPhone, in the same order, and nobody's older
   companion changes. Run: node --test test/bot-looks.test.js             */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const read = function (f) { return fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n"); };
const window = { addEventListener: function () { /* no other tabs */ } };
const ctx = vm.createContext({ window: window, navigator: {}, document: {}, console: console, Intl: Intl, localStorage: { getItem: function () { return null; }, setItem: function () { /* none */ } } });
window.LM = ctx.LM = {};
["js/bot-core.js", "js/bot-avatar.js"].forEach(function (f) { vm.runInContext(read(f), ctx); });
const C = ctx.LM.botCore, A = ctx.LM.botAvatar;
const plain = function (x) { return JSON.parse(JSON.stringify(x)); };
const mascot = read("ios-bot/LumiWidgets/Mascot.swift"), shapes = read("ios-bot/LumiWidgets/BodyShape.swift"), companion = read("ios-bot/LuminaBot/Core/Companion.swift");

test("faces: the same ones in the same order, and the old ones where they were", function () {
  const ios = Array.from(mascot.matchAll(/FaceStyle\(name: "([^"]+)", eyes: \.(\w+), mouth: \.(\w+)/g)).map(function (m) { return m.slice(1, 4); });
  assert.deepStrictEqual(plain(A.FACES.map(function (f) { return [f.name, f.eyes, f.mouth]; })), ios);
  assert.deepStrictEqual(plain(A.FACES.slice(0, 21).map(function (f) { return f.name; })), ["Classic", "Dots", "Big eyes", "Cat", "Joyful", "Calm", "Wink", "Sparkle", "In love", "Boxy", "Wide",
    "Fang", "One eye", "Lashes", "Surprised", "Cheeky", "Freckles", "Serious", "Shades", "Shy", "Moon"]);
});

test("colours: the same ones in the same order, and the old ones where they were", function () {
  const ios = Array.from(companion.matchAll(/^ {8}\(0x(\w{6}), 0x(\w{6})\)/gm)).map(function (m) { return ["#" + m[1], "#" + m[2]]; });
  assert.deepStrictEqual(plain(C.COLORS), ios);
  assert.deepStrictEqual([ios.length, ios[0], ios[20]], [52, ["#3b82f6", "#8b5cf6"], ["#ef4444", "#f59e0b"]]);
  assert.ok(ios.slice(0, 28).every(function (c) { return c[0] !== c[1]; }) && ios.slice(28).every(function (c) { return c[0] === c[1]; }), "28 on are flat");
});

test("shapes: the same outlines in both apps, as tools/companion-shapes.js draws them", function () {
  const made = require("../tools/companion-shapes.js");
  const ios = Object.fromEntries(Array.from(shapes.matchAll(/BodyShape\("(\w+)", "(\w+)", \.(\w+), ([-\d.]+), ([-\d.]+)(?:,\s+"([^"]+)")?\)/g)).map(function (m) { return [m[1], m.slice(2)]; }));
  assert.strictEqual(A.SHAPES.length, 18);
  assert.strictEqual(Object.keys(ios).length, 18);
  A.SHAPES.forEach(function (x) {
    const o = ios[x.id];
    assert.deepStrictEqual([x.name, x.group, x.y, x.k], [o[0], o[1], +o[2], +o[3]], x.id);
    assert.strictEqual(o[4], made[x.id], x.id);
    if (x.r) assert.deepStrictEqual(plain(x.r), made[x.id].split(" ").map(function (n) { return n / 1000; }), x.id);
  });
});

test("every shape, face and colour is in one group of the editor, once", function () {
  const once = function (groups, all) { assert.deepStrictEqual(plain(groups).flatMap(function (g) { return g[1]; }).sort(), plain(all).sort()); };
  once(A.SHAPE_GROUPS, A.SHAPES.map(function (x) { return x.id; }));
  once(A.FACE_GROUPS, A.FACES.map(function (f, i) { return i; }).filter(function (i) { return i !== C.MOON_FACE; }));
  once(C.COLOR_GROUPS, C.COLORS.map(function (c, i) { return i; }));
  const ios = Array.from(mascot.slice(mascot.indexOf("static let groups")).matchAll(/\("([^"]+)", \[([\d, ]+)\]\)/g)).map(function (m) { return [m[1], m[2].split(", ").map(Number)]; });
  assert.deepStrictEqual(plain(A.FACE_GROUPS), ios);
});

test("companions from before shapes keep their look", function () {
  assert.deepStrictEqual(plain(A.look({ look: 3, face: 7 })), { face: 7, body: "round" });
  assert.deepStrictEqual(plain(A.look({})), { face: 0, body: "round" });
  assert.deepStrictEqual(plain(A.look({ face: C.MOON_FACE })), { face: 0, body: "moon" }, "Lumi, and anyone who picked Moon");
  assert.deepStrictEqual(plain(A.look({ face: 5, body: "from-a-newer-version" })), { face: 5, body: "round" });
  const s = C.migrate({ v: 2, bots: [{ id: "a", name: "Mochi", look: 30, face: 40, body: "cat", messages: [] }], groups: [] });
  assert.strictEqual(s.bots.find(function (b) { return b.id === "a"; }).body, "cat");
});

test("the names have Thai on the iPhone and on the web", function () {
  const ios = JSON.parse(read("ios-bot/LuminaBot/Localizable.xcstrings")).strings, web = read("js/i18n/th.js");
  const names = A.SHAPES.concat(A.FACES).map(function (x) { return x.name; }).concat(A.SHAPE_GROUPS, A.FACE_GROUPS, C.COLOR_GROUPS).map(function (x) { return Array.isArray(x) ? x[0] : x; });
  names.concat("Shape", "Face", "Colour", "Look").forEach(function (n) {
    assert.ok(ios[n] && ios[n].localizations.th, n + " on the iPhone");
    assert.ok(web.indexOf('\n "' + n + '": "') >= 0, n + " on the web");
  });
});
