/* The front page and signing in: what a visitor types is kept for them, and
   the pages have every piece js/landing.js and js/login.js reach for. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

/* a checkout on Windows has \r\n; a browser reads both the same */
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");

function auth(desktop) {
  const kept = new Map();
  const store = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const window = { LM: {}, luminaDesktop: desktop ? {} : undefined };
  const box = { window: window, LM: window.LM, localStorage: store, sessionStorage: store, document: {}, location: {}, console: console, Date: Date, JSON: JSON, URLSearchParams: URLSearchParams };
  vm.runInNewContext(read("js/auth.js"), box);
  return { first: window.LM.auth.firstMessage, kept: kept };
}

test("the first message is kept, shown, and given out once", function () {
  const a = auth();
  assert.equal(a.first.peek(), null);
  a.first.save("Quiz me on cells");
  assert.equal(a.first.peek().text, "Quiz me on cells");
  const got = a.first.take();
  assert.equal(got.text, "Quiz me on cells");
  assert.equal(got.fresh, true);
  assert.equal(a.first.take(), null);
});

test("an older first message isn't sent by itself, and a day-old one is dropped", function () {
  const a = auth();
  const put = (ago) => a.kept.set("lumina.firstMessage", JSON.stringify({ text: "hi", at: Date.now() - ago }));
  put(2 * 3600e3);
  assert.equal(a.first.take().fresh, false);
  put(25 * 3600e3);
  assert.equal(a.first.take(), null);
  put(-3600e3);
  assert.equal(a.first.take(), null, "a time in the future");
  a.kept.set("lumina.firstMessage", "{broken");
  assert.equal(a.first.take(), null);
});

test("the pages have every piece their scripts use", function () {
  const ids = (js) => new Set(Array.from(read(js).matchAll(/\$\("([a-z-]+)"\)/g)).map((m) => m[1]));
  const has = (page, js) => ids(js).forEach((id) => assert.match(read(page), new RegExp('id="' + id + '"'), page + " has no #" + id));
  has("landing.html", "js/landing.js");
  has("th.html", "js/landing.js");
  has("login.html", "js/login.js");
});

test("signing in speaks every language: each of its words is a key with a Thai text", function () {
  let dict = {};
  vm.runInNewContext(read("js/i18n/th.js"), { LM: { i18n: { register: (l, d) => { dict = d; } } } });
  const js = read("js/login.js");
  const words = new Set(Array.from(js.matchAll(/\bt\("([^"]+)"/g)).map((m) => m[1]));
  Array.from(js.matchAll(/: "([A-Z][^"]+)"|\? "([A-Z][^"]+)"|return "([A-Z][^"]+)"/g)).forEach((m) => words.add(m[1] || m[2] || m[3]));
  assert.ok(words.size > 25, String(words.size));
  words.forEach((w) => assert.ok(dict[w], "no Thai for: " + w));
});

test("the front page's quiz and flashcards read as the app would read them, in both languages", function () {
  const window = { LM: {} };
  vm.runInNewContext(read("js/study.js"), { window: window, LM: window.LM });
  ["landing.html", "th.html"].forEach(function (page) {
    const got = Array.from(read(page).matchAll(/data-study-src="(\w+)">\s*<template>([\s\S]*?)<\/template>/g));
    assert.deepEqual(got.map((m) => m[1]), ["quiz", "cards"], page);
    got.forEach(function (m) {
      const items = window.LM.study._read(m[1], m[2]);
      assert.equal(items.items.length, 3, page + " " + m[1]);
      assert.equal(items.rest.trim(), "", page + " " + m[1]);
    });
  });
});

test("the Thai front page has every word the quiz and flashcards say, the same as the app's", function () {
  let dict = {};
  vm.runInNewContext(read("js/i18n/th.js"), { LM: { i18n: { register: (l, d) => { dict = d; } } } });
  const words = JSON.parse(read("th.html").match(/words: (\{.*?\}),\n/)[1]);
  Object.keys(words).forEach((k) => assert.equal(words[k], dict[k], k));
  ["Quiz", "Next question", "See your score", "Correct", "Not quite", "Show answer", "Again", "Got it", "Start over", "Show all"].forEach((k) => assert.ok(words[k], k));
});

test("the scrolling part and its still version switch on the same test", function () {
  const live = read("js/landing.js").match(/LIVE = matchMedia\("([^"]+)"\)/)[1];
  assert.ok(read("css/landing.css").includes("@media " + live + " {"));
});

test("the display font and the moon are served everywhere the pages ask for them", function () {
  const css = read("css/themes.css");
  const files = Array.from(css.matchAll(/url\("\.\.\/(assets\/fonts\/[^"]+)"\)/g)).map((m) => m[1]).concat("assets/glass-moon.webp");
  assert.equal(files.length, 4);
  files.forEach(function (f) {
    assert.ok(fs.existsSync(path.join(__dirname, "..", f)), f);
    ["server/server.js", "rust/lumina-server/src/static_routes.rs", "sw.js"].forEach((s) => assert.ok(read(s).includes('"/' + f + '"'), s + " lacks " + f));
  });
});
