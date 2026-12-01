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
   ========================================================================== */
(function (root) {
  "use strict";

  const ALL = "*";

  const PLANS = {
    free: {
      label: "Free",
      price: 0,
      tagline: "Try Lumina",
      daily: 20,
      models: ["lumina-comet", "lumina-flash"],
      spaces: ["chat"],
      perks: ["20 messages a day", "Lumina Comet 1.0 and Flash 1.5", "Web search, photos and PDFs"]
    },
    pro: {
      label: "Pro",
      price: 19,
      tagline: "Every model and space",
      daily: 200,
      models: ALL,
      spaces: ALL,
      perks: ["200 messages a day", "Every model: Flash 1.5, Comet, Aurora, Eclipse", "Lumina Code and Lumina Bot"]
    },
    max: {
      label: "Max",
      price: 100,
      tagline: "For daily heavy use",
      daily: 1000,
      models: ALL,
      spaces: ALL,
      perks: ["1,000 messages a day (5× Pro)", "Everything in Pro"]
    },
    ultra: {
      label: "Ultra",
      price: 250,
      tagline: "The highest limits",
      daily: 3000,
      models: ALL,
      spaces: ALL,
      perks: ["3,000 messages a day (15× Pro)", "Everything in Max"]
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

  /* model ids are backend ids ("lumina-aurora"), spaces are "chat" | "code" | "bot" */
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

  /* usage resets at 00:00 UTC */
  function nextReset(now) {
    const d = new Date(now || Date.now());
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  }

  const api = {
    PLANS: PLANS,
    ORDER: ORDER,
    normalize: normalize,
    canUseModel: canUseModel,
    canUseSpace: canUseSpace,
    cheapestFor: cheapestFor,
    nextReset: nextReset
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.LM = root.LM || {}; root.LM.plans = api; }
})(typeof window !== "undefined" ? window : this);
