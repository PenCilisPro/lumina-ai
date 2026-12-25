/* ==========================================================================
   Lumina AI — plans and usage limits (single source of truth)
   --------------------------------------------------------------------------
   Loaded by the browser (window.LM.plans) AND required by the server
   (server/shared.js), so the limits the UI shows are the limits the
   backend enforces.

   A user's plan lives in their Supabase account's app_metadata.plan
   ("free" | "pro" | "max" | "ultra"). app_metadata can only be written
   with the service-role key (dashboard, SQL, or a payment webhook), never
   by the user, so it is safe to trust. Missing or unknown = "free".

   USAGE IS WEIGHTED BY MODEL. `daily` is a budget of usage units, and
   every message spends COST[model] units: the bigger the model, the
   faster the budget runs out. Budgets were set so each plan still gets
   the same number of messages on its main model as before weighting
   (Free: 40 Flash, Pro: 200 Aurora); smaller models stretch further,
   Eclipse runs out faster.
   ========================================================================== */
(function (root) {
  "use strict";

  const ALL = "*";

  /* usage units per message. Lumina Code models cost the same as the
     chat model they run on. Unknown ids cost the most, never the least. */
  const COST = {
    "lumina-flash": 1,
    "lumina-comet": 2,
    "lumina-code-fast": 2,
    "lumina-aurora": 3,
    "lumina-aurora-2": 3,
    "lumina-code": 3,
    "lumina-eclipse": 5,
    "lumina-eclipse-3": 5,
    "lumina-guard": 5,
    /* one generated image (Images space, server/images.js) */
    "lumina-image": 4
  };
  const MAX_COST = 5;

  function costOf(modelId) {
    return Object.prototype.hasOwnProperty.call(COST, modelId) ? COST[modelId] : MAX_COST;
  }

  const PLANS = {
    free: {
      tasks: 0,
      label: "Free",
      price: 0,
      tagline: "Try Lumina",
      daily: 40,
      models: ["lumina-flash"],
      spaces: ["chat"],
      perks: ["About 40 Flash messages a day", "Lumina Flash 1.5", "Web search, photos and PDFs"]
    },
    pro: {
      tasks: 10,
      label: "Pro",
      price: 19,
      tagline: "Every model and space",
      daily: 600,
      models: ALL,
      spaces: ALL,
      perks: ["About 200 Aurora or 120 Eclipse messages a day", "Every model: Flash 1.5, Comet, Aurora, Eclipse", "Lumina Code and Lumina Bot", "Connectors: GitHub, Google Workspace and MCP servers"]
    },
    max: {
      tasks: 25,
      label: "Max",
      price: 100,
      tagline: "For daily heavy use",
      daily: 3000,
      models: ALL,
      spaces: ALL,
      perks: ["5× the usage of Pro", "Everything in Pro"]
    },
    ultra: {
      tasks: 50,
      label: "Ultra",
      price: 250,
      tagline: "The highest limits",
      daily: 9000,
      models: ALL,
      spaces: ALL,
      perks: ["15× the usage of Pro", "Everything in Max"]
    }
  };

  const ORDER = ["free", "pro", "max", "ultra"];

  function normalize(plan) {
    plan = String(plan || "").toLowerCase();
    return Object.prototype.hasOwnProperty.call(PLANS, plan) ? plan : "free";
  }

  function allows(list, item) {
    return list === ALL || list.indexOf(item) >= 0;
  }

  /* model ids are backend ids ("lumina-aurora"), spaces are "chat" | "code" | "bot" | "tasks" | "images" | "connectors" */
  function canUseModel(plan, modelId) { return allows(PLANS[normalize(plan)].models, modelId); }
  function canUseSpace(plan, space) { return allows(PLANS[normalize(plan)].spaces, space); }

  /* the cheapest plan that unlocks a model / space — for "Upgrade to Pro" labels */
  function cheapestFor(kind, item) {
    for (let i = 0; i < ORDER.length; i++) {
      const p = PLANS[ORDER[i]];
      if (allows(kind === "space" ? p.spaces : p.models, item)) return ORDER[i];
    }
    return "pro";
  }

  /* how many scheduled tasks a plan may keep (running or paused) */
  function taskLimit(plan) { return PLANS[normalize(plan)].tasks; }

  /* how many replies may be written at the same time (server/replies.js) */
  function activeReplies(plan) { return normalize(plan) === "free" ? 2 : 6; }

  /* usage resets at 00:00 UTC */
  function nextReset(now) {
    const d = new Date(now || Date.now());
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  }

  const api = {
    PLANS: PLANS,
    ORDER: ORDER,
    COST: COST,
    costOf: costOf,
    normalize: normalize,
    canUseModel: canUseModel,
    canUseSpace: canUseSpace,
    cheapestFor: cheapestFor,
    taskLimit: taskLimit,
    activeReplies: activeReplies,
    nextReset: nextReset
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.LM = root.LM || {}; root.LM.plans = api; }
})(typeof window !== "undefined" ? window : this);
