/* The model list lives in several places (server, web picker, plans, iOS,
   scheduled tasks). These tests keep them describing the same models, so a
   name never points at one model on the web and another on a phone. The
   Rust server is checked against server/shared.js in
   rust/lumina-server/tests/compat.rs. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const { MODELS } = require("../server/shared.js");
const PLANS = require("../js/plans.js");

/* js/config.js is a browser script that sets LM.config */
function webConfig() {
  const ctx = { LM: {} };
  ctx.window = ctx;
  vm.runInNewContext(read("js/config.js"), ctx);
  return ctx.LM.config;
}

/* LuminaModel(name: "...", id: "...", summary: "...", more: true, legacy: false) */
function iosChatModels() {
  const re = /LuminaModel\(name: "([^"]+)", id: "([^"]+)", summary: "([^"]+)", more: (true|false), legacy: (true|false)\)/g;
  return [...read("ios/Lumina/Core/Config.swift").matchAll(re)].map((m) => ({
    name: m[1], id: m[2], summary: m[3], more: m[4] === "true", legacy: m[5] === "true"
  }));
}

function stringList(src, after) {
  const block = src.split(after)[1].split("]")[0];
  return [...block.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
}

test("every picker model is a server model with the same label", function () {
  const cfg = webConfig();
  for (const [name, id] of Object.entries(cfg.models)) {
    assert.ok(Object.prototype.hasOwnProperty.call(MODELS, id), name + " -> " + id + " is not in server MODELS");
    assert.equal(MODELS[id].label, name, "label of " + id);
    assert.ok(cfg.modelDescriptions[name], "description for " + name);
    assert.ok(cfg.contextWindows[id], "context window for " + id);
  }
  for (const name of cfg.moreModels.concat(cfg.legacyModels)) {
    assert.ok(cfg.models[name], name + " is listed but not a model");
  }
  for (const target of Object.values(cfg.legacyModelNames)) {
    assert.ok(cfg.models[target], "old names must rename to a current model, not " + target);
  }
});

test("the iOS picker lists the same models as the web picker", function () {
  const cfg = webConfig();
  const ios = iosChatModels();
  assert.deepEqual(ios.map((m) => m.name), Object.keys(cfg.models));
  for (const m of ios) {
    assert.equal(m.id, cfg.models[m.name], "iOS id of " + m.name);
    assert.equal(m.summary, cfg.modelDescriptions[m.name], "iOS summary of " + m.name);
    assert.equal(m.legacy, cfg.legacyModels.includes(m.name), "iOS legacy flag of " + m.name);
    assert.equal(m.more, cfg.moreModels.includes(m.name) || m.legacy, "iOS More models flag of " + m.name);
  }
});

test("every server model has a price, on the web and on iOS", function () {
  const swift = read("ios/Lumina/Core/Config.swift");
  const block = swift.split("private static let costs: [String: Int] = [")[1].split("]")[0];
  const iosCost = Object.fromEntries([...block.matchAll(/"([a-z0-9-]+)":\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  for (const id of Object.keys(MODELS)) {
    assert.ok(Object.prototype.hasOwnProperty.call(PLANS.COST, id), "js/plans.js has no cost for " + id);
    assert.equal(iosCost[id], PLANS.COST[id], "iOS cost of " + id);
  }
});

test("scheduled tasks offer the same chat models on the server and iOS", function () {
  const server = stringList(read("server/tasks.js"), "const TASK_MODELS = [");
  const ios = [...read("ios/Lumina/Core/TasksService.swift").matchAll(/TaskOption\(id: "(lumina-[a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ios, server);
  for (const id of server) assert.ok(MODELS[id], "task model " + id + " is not a server model");
  assert.deepEqual(server.slice().sort(), Object.values(webConfig().models).sort(), "tasks should offer every chat model");
});

test("no model is described as the smartest or most capable (PRODUCT.md)", function () {
  const descriptions = Object.values(webConfig().modelDescriptions).concat(iosChatModels().map((m) => m.summary));
  for (const d of descriptions) {
    assert.doesNotMatch(d, /smartest|most capable|best model/i, d);
  }
});

test("no model runs on one that NVIDIA switched off or that never answers", function () {
  const gone = /gpt-oss|kimi-k3|glm-5\.3|bolt-e4b|minimax|step-5/;
  for (const [key, m] of Object.entries(MODELS)) {
    if (!process.env["LUMINA_MODEL_" + key.slice(7).toUpperCase().replace(/-/g, "_")]) assert.doesNotMatch(m.id, gone, key);
    assert.doesNotMatch(m.fallbackId, gone, key + " backup");
  }
});

test("every model has a backup upstream that differs from its first choice", function () {
  for (const [key, m] of Object.entries(MODELS)) {
    assert.ok(m.fallbackId, key + " has no fallbackId");
    assert.notEqual(m.fallbackId, m.id, key + " falls back to itself");
  }
});

test("backup models never show in the app's model text", function () {
  const ids = new Set(Object.values(MODELS).map((m) => m.fallbackId));
  const shown = JSON.stringify(webConfig()) + read("ios/Lumina/Core/Config.swift");
  for (const id of ids) assert.ok(!shown.includes(id), id + " is named in user-facing config");
});
