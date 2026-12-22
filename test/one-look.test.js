/* One look: the website and both iPhone apps share the same colours, and
   the quiet text in them stays readable (DESIGN.md, "One look"). */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = function (p) { return fs.readFileSync(path.join(__dirname, "..", p), "utf8"); };
const css = read("css/themes.css");
const swift = read("ios/Lumina/Views/Theme.swift");
const THEMES = ["lumina-dark", "midnight", "aurora", "deep-space", "light"];

function rgb(hex) { return [0, 2, 4].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); }); }
function mix(a, b, t) { return a.map(function (v, i) { return v * t + b[i] * (1 - t); }); }
function lum(c) {
  const f = c.map(function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
}
function contrast(a, b) { a = lum(a); b = lum(b); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }

/* a theme's block, with the base values under it */
function web(theme) {
  const vars = {};
  const blocks = [/:root \{([\s\S]*?)\n\}/.exec(css)[1]];
  const own = new RegExp(':root\\[data-theme="' + theme + '"\\] \\{([\\s\\S]*?)\\n\\}').exec(css);
  if (own) blocks.push(own[1]);
  blocks.forEach(function (b) { b.replace(/--([\w-]+):\s*([^;]+);/g, function (_, k, v) { vars[k] = v.trim(); return _; }); });
  return vars;
}
function ios(theme) {
  const line = new RegExp('"' + theme + '": Palette\\(([^)]*)\\)').exec(swift)[1];
  const out = {};
  line.replace(/(\w+): 0x([0-9a-f]{6})/g, function (_, k, v) { out[k] = v; return _; });
  return out;
}

test("both iPhone apps carry the same Theme.swift", function () {
  assert.equal(read("ios-bot/LuminaBot/Shared/Theme.swift"), swift);
});

THEMES.forEach(function (t) {
  test(t + ": the website and the iPhone apps use the same colours", function () {
    const w = web(t), i = ios(t);
    assert.equal(w["bg-primary"], "#" + i.background);
    assert.equal(w["text-primary"], "#" + i.text);
    assert.equal(w["text-secondary"], "#" + i.textSecondary);
    assert.equal(w["text-muted"], "#" + i.muted);
  });

  test(t + ": quiet text and your own bubble are readable", function () {
    const w = web(t), i = ios(t);
    const muted = rgb(i.muted), page = rgb(i.background);
    /* on the page, on a card, and in the message box */
    [page, rgb(i.bubble), rgb(w["composer-bg"].slice(1))].forEach(function (bg) {
      assert.ok(contrast(muted, bg) >= 4.5, "quiet text is " + contrast(muted, bg).toFixed(2) + ":1");
    });
    const share = Number(/color-mix\(in srgb, var\(--accent-primary\) (\d+)%/.exec(w.bubble)[1]) / 100;
    const swiftShare = /static var bubble: Color \{ Color\(hex: mix\(accentA, palette\.background, palette\.dark \? ([\d.]+) : ([\d.]+)\)\) \}/.exec(swift);
    assert.equal(share, Number(swiftShare[t === "light" ? 2 : 1]));
    ["3b82f6", "8b5cf6", "6366f1", "7c3aed", "06b6d4"].forEach(function (accent) {
      const bubble = mix(rgb(accent), page, share);
      assert.ok(contrast(rgb(i.text), bubble) >= 4.5, "text in the " + accent + " bubble");
      assert.ok(contrast(bubble, page) >= 1.17, accent + " bubble against the page is " + contrast(bubble, page).toFixed(2));
    });
  });
});

test("phones get the flat shared look, not a second design", function () {
  assert.ok(!fs.existsSync(path.join(__dirname, "..", "css/glass.css")));
  ["index.html", "settings.html", "login.html"].forEach(function (p) { assert.match(read(p), /css\/phone\.css/); });
});

test("the local server and the Tauri app send the right file for what the pages ask for", function () {
  const root = path.join(__dirname, "..");
  const node = Array.from(read("server/server.js").split("const STATIC_ROUTES = [")[1].split("];")[0].matchAll(/"(\/[^"]+)",\s*"([^"]+)"/g));
  const rust = Array.from(read("rust/lumina-server/src/static_routes.rs").matchAll(/\("(\/[^"]+)",\s*"([^"]+)"\)/g));
  [["server.js", node], ["static_routes.rs", rust]].forEach(function (x) {
    const served = new Map(x[1].map(function (m) { return [m[1], m[2]]; }));
    assert.ok(served.size > 40, x[0] + " list was read");
    assert.equal(served.get("/css/phone.css"), "css/phone.css", x[0]);
    ["index.html", "settings.html", "login.html", "landing.html"].forEach(function (p) {
      Array.from(read(p).matchAll(/(?:src|href)="((?:css|js)\/[^"?]+)/g)).forEach(function (m) {
        if (served.has("/" + m[1])) assert.equal(served.get("/" + m[1]), m[1], x[0] + ": wrong file for " + m[1]);
        assert.ok(fs.existsSync(path.join(root, m[1])), m[1] + " is missing");
      });
    });
  });
});

test("people never read developer words or the computer's address in the Code tab", function () {
  /* text in quotes; the model's own instructions in agent.js are not shown */
  ["index.html", "js/code.js", "js/runner.js"].forEach(function (p) {
    const shown = read(p).replace(/\/\*[\s\S]*?\*\//g, "").match(/"[^"\n]*"/g).join("\n");
    assert.doesNotMatch(shown, /\b(your|the|this) VM\b/i, p);
    assert.doesNotMatch(shown, /\bagentic\b|ts\.net/i, p);
  });
});

test("the iPhone apps say \"Lumina's computer\" too", function () {
  const walk = function (d) {
    return fs.readdirSync(path.join(__dirname, "..", d), { withFileTypes: true }).flatMap(function (e) {
      return e.isDirectory() ? walk(d + "/" + e.name) : e.name.endsWith(".swift") ? [d + "/" + e.name] : [];
    });
  };
  walk("ios/Lumina").concat(walk("ios-bot/LuminaBot")).forEach(function (p) {
    const code = read(p).split("\n").filter(function (l) { return !/^\s*\/\//.test(l) && l.indexOf("replacingOccurrences") < 0; }).join("\n");
    assert.doesNotMatch(code, /"[^"\n]*\b(your|this) VM('s)?\b(?! has)/i, p);
    assert.doesNotMatch(code, /agentic/, p);
  });
});
