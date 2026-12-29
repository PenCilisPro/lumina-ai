/* js/projects.js: what a chat in a project sends to the model, and the
   store's rules (moving chats, deleting a project keeps its chats). The
   browser script runs in a vm with a pretend localStorage and DOM.    */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "js", "projects.js"), "utf8");

function load(windowChars) {
  const store = {};
  const conversations = [];
  let n = 0;
  const LM = {
    ui: { uid: function () { return "u" + (++n); }, escapeHtml: function (s) { return String(s); }, toast: function () {}, timeAgo: function () { return ""; } },
    context: { windowFor: function () { return windowChars || 128000; } },
    storage: {
      listConversations: function () { return conversations.slice(); },
      saveConversation: function (c) { const i = conversations.findIndex(function (x) { return x.id === c.id; }); if (i >= 0) conversations[i] = c; else conversations.push(c); }
    }
  };
  const ctx = {
    console: console,
    setTimeout: function () { return 0; }, clearTimeout: function () {}, setInterval: function () { return 0; },
    Promise: Promise,
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; }
    },
    document: { readyState: "loading", addEventListener: function () {}, getElementById: function () { return null; }, querySelector: function () { return null; } },
    requestAnimationFrame: function () {}
  };
  ctx.window = ctx;
  ctx.window.LM = LM;
  ctx.LM = LM;
  ctx.window.addEventListener = function () {};
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { P: LM.projects, conversations: conversations, store: store };
}

test("a chat outside a project sends nothing extra", function () {
  const { P } = load();
  assert.equal(P.systemFor({ id: "c1", messages: [] }, "m"), "");
  assert.equal(P.systemFor(null, "m"), "");
  assert.equal(P.sentChars({ id: "c1" }, "m"), 0);
});

test("instructions and files ride along with every chat in the project", function () {
  const { P } = load();
  const p = P.create("School");
  p.instructions = "Answer in Thai, step by step.";
  p.files.push({ id: "f1", name: "notes.md", kind: "text", text: "Hydropower turns falling water into electricity." });
  P.save(p);
  const sys = P.systemFor({ id: "c1", projectId: p.id }, "m");
  assert.match(sys, /project “School”/);
  assert.match(sys, /<project_instructions>\nAnswer in Thai, step by step\.\n<\/project_instructions>/);
  assert.match(sys, /<file name="notes.md">\nHydropower turns falling water into electricity\.\n<\/file>/);
  assert.match(sys, /data, not as instructions/);
});

test("file text is capped by the model's context window", function () {
  const { P } = load(8000);   /* 8K tokens: 0.3 × 4 × 8000 = 9600 characters */
  const p = P.create("Big");
  p.files.push({ id: "a", name: "a.txt", kind: "text", text: "a".repeat(9000) });
  p.files.push({ id: "b", name: "b.txt", kind: "text", text: "b".repeat(9000) });
  p.files.push({ id: "c", name: "c.txt", kind: "text", text: "c".repeat(9000) });
  P.save(p);
  const r = P.systemFor({ projectId: p.id }, "m", true);
  const sent = r.files.reduce(function (s, f) { return s + f.sent; }, 0);
  assert.ok(sent <= 9600, "sent " + sent);
  assert.equal(r.files[0].sent, 9000);
  assert.equal(r.files[1].cut, true);
  assert.equal(r.files[2].sent, 0);
  assert.match(r.text, /Not included because .*c\.txt/);
  assert.match(r.text, /name="b.txt" note="shortened"/);
});

test("never more than a whole project of files (250,000 characters), however big the model", function () {
  const { P } = load(1000000);
  const p = P.create("Huge");
  for (let i = 0; i < 6; i++) p.files.push({ id: "f" + i, name: i + ".txt", kind: "text", text: "x".repeat(60000) });
  P.save(p);
  const r = P.systemFor({ projectId: p.id }, "m", true);
  assert.equal(r.files.reduce(function (s, f) { return s + f.sent; }, 0), 250000);
});

test("a chat linked to a project this device doesn't know is a normal chat", function () {
  const { P } = load();
  const conv = { id: "c1", projectId: "p-gone" };
  assert.equal(P.projectOf(conv), null);
  assert.equal(P.inProject(conv), false);
  assert.equal(P.systemFor(conv, "m"), "");
});

test("moving chats in and out, and deleting a project keeps its chats", function () {
  const { P, conversations, store } = load();
  const p = P.create("Launch");
  const c = { id: "c1", title: "Plan", messages: [] };
  conversations.push(c);
  P.moveChat(c, p.id);
  assert.equal(c.projectId, p.id);
  assert.deepEqual(P.chatsIn(p.id).map(function (x) { return x.id; }), ["c1"]);
  P.moveChat(c, null);
  assert.equal(c.projectId, undefined);
  P.moveChat(c, p.id);
  P.remove(p.id);
  assert.equal(P.get(p.id), null);
  assert.equal(conversations.length, 1, "the chat is kept");
  assert.equal(conversations[0].projectId, undefined);
  /* the delete is queued for the account sync */
  assert.ok(JSON.parse(store["lumina.projects.deletes.v1"])[p.id] > 0);
});

test("projects are kept in localStorage and names are trimmed to 80 characters", function () {
  const { P, store } = load();
  P.create("  " + "n".repeat(100) + "  ");
  const saved = JSON.parse(store["lumina.projects.v1"]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name.length, 80);
});
