/* js/plans.js: the limits the UI shows are the limits the server enforces. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./helpers");

const { plans, shared } = load();

test("normalize: known plans pass, anything else is free", function () {
  for (const p of ["free", "pro", "max", "ultra"]) assert.equal(plans.normalize(p), p);
  assert.equal(plans.normalize("PRO"), "pro");
  for (const p of [undefined, null, "", "platinum", "constructor", "__proto__", "toString", 42]) {
    assert.equal(plans.normalize(p), "free", "plan " + String(p));
  }
});

test("ORDER lists every plan once, cheapest first", function () {
  assert.deepEqual([...plans.ORDER].sort(), Object.keys(plans.PLANS).sort());
  for (let i = 1; i < plans.ORDER.length; i++) {
    const lo = plans.PLANS[plans.ORDER[i - 1]], hi = plans.PLANS[plans.ORDER[i]];
    assert.ok(hi.price > lo.price, plans.ORDER[i] + " costs more than " + plans.ORDER[i - 1]);
    assert.ok(hi.daily > lo.daily, plans.ORDER[i] + " has a bigger daily budget");
    assert.ok(hi.tasks >= lo.tasks, plans.ORDER[i] + " keeps at least as many tasks");
  }
});

test("free gets Comet and Flash in chat only", function () {
  assert.ok(plans.canUseModel("free", "lumina-comet"));
  assert.ok(plans.canUseModel("free", "lumina-flash"));
  for (const m of ["lumina-aurora", "lumina-eclipse", "lumina-code", "lumina-guard", "lumina-aurora-2", "lumina-eclipse-3"]) {
    assert.equal(plans.canUseModel("free", m), false, m);
  }
  assert.ok(plans.canUseSpace("free", "chat"));
  for (const s of ["code", "bot", "tasks", "images", "connectors"]) assert.equal(plans.canUseSpace("free", s), false, s);
  assert.equal(plans.taskLimit("free"), 0);
});

test("paid plans unlock every model and space", function () {
  for (const p of ["pro", "max", "ultra"]) {
    for (const m of Object.keys(shared.MODELS)) assert.ok(plans.canUseModel(p, m), p + " / " + m);
    for (const s of ["chat", "code", "bot", "tasks", "images", "connectors"]) assert.ok(plans.canUseSpace(p, s), p + " / " + s);
  }
});

test("an unknown plan gets free's access, not more", function () {
  assert.equal(plans.canUseModel("platinum", "lumina-eclipse"), false);
  assert.equal(plans.taskLimit(undefined), 0);
});

test("cheapestFor names the plan to upgrade to", function () {
  assert.equal(plans.cheapestFor("model", "lumina-comet"), "free");
  assert.equal(plans.cheapestFor("model", "lumina-eclipse"), "pro");
  assert.equal(plans.cheapestFor("space", "chat"), "free");
  assert.equal(plans.cheapestFor("space", "code"), "pro");
});

test("every server model has a usage cost, and unknown ids cost the most", function () {
  const max = Math.max(...Object.values(plans.COST));
  for (const m of Object.keys(shared.MODELS)) {
    assert.ok(Object.prototype.hasOwnProperty.call(plans.COST, m), m + " is missing from COST, so it silently costs " + max);
  }
  assert.equal(plans.costOf("lumina-not-a-model"), max);
  assert.equal(plans.costOf("constructor"), max);
  assert.equal(plans.costOf("lumina-flash"), 1);
});

test("budgets match the advertised message counts", function () {
  /* perks promise these; if a COST or daily changes, the copy has to change too */
  assert.equal(plans.PLANS.free.daily / plans.costOf("lumina-comet"), 20);
  assert.equal(plans.PLANS.free.daily / plans.costOf("lumina-flash"), 40);
  assert.equal(plans.PLANS.pro.daily / plans.costOf("lumina-aurora"), 200);
  assert.equal(plans.PLANS.pro.daily / plans.costOf("lumina-eclipse"), 120);
  assert.equal(plans.PLANS.max.daily / plans.PLANS.pro.daily, 5);
  assert.equal(plans.PLANS.ultra.daily / plans.PLANS.pro.daily, 15);
});

test("usage resets at the next 00:00 UTC", function () {
  assert.equal(plans.nextReset(Date.UTC(2026, 11, 11, 3, 0)), Date.UTC(2026, 11, 12));
  assert.equal(plans.nextReset(Date.UTC(2026, 11, 31, 23, 59, 59)), Date.UTC(2027, 0, 1));
  assert.equal(plans.nextReset(Date.UTC(2026, 11, 11)), Date.UTC(2026, 11, 12));
});
