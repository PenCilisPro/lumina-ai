/* ==========================================================================
   Lumina AI — image generation: POST /api/images
   Used by the local dev server (server/server.js) and the Vercel function
   (api/images.js). Same account rules as /api/chat: the caller must be
   signed in, their plan must include the "images" space, and every image
   spends PLANS.COST["lumina-image"] units of the daily budget.

   Upstream (https://ai.api.nvidia.com/v1/genai/<model>):
   - Square images: FLUX.2 [klein] 4B, Black Forest Labs' fastest model.
     NVIDIA's hosted klein only takes 1024x1024, no seed, cfg_scale >= 1.
   - Other shapes, and squares when klein fails: FLUX.1 [schnell].
   Override with LUMINA_IMAGE_MODEL_FAST / LUMINA_IMAGE_MODEL.
   ========================================================================== */
"use strict";

const shared = require("./shared");
const PLANS = shared.PLANS;

const GENAI_BASE = "https://ai.api.nvidia.com/v1/genai/";
const FAST_MODEL = process.env.LUMINA_IMAGE_MODEL_FAST || "black-forest-labs/flux.2-klein-4b";
const IMAGE_MODEL = process.env.LUMINA_IMAGE_MODEL || "black-forest-labs/flux.1-schnell";
const COST_KEY = "lumina-image";
const MAX_PROMPT = 1000;

/* FLUX on NVIDIA takes widths/heights from 768 to 1344 in steps of 64. */
const SIZES = {
  "1:1": [1024, 1024],
  "16:9": [1344, 768],
  "9:16": [768, 1344],
  "4:3": [1152, 896],
  "3:4": [896, 1152]
};

/* Short style hints appended to the prompt. "none" adds nothing. */
const STYLES = {
  none: "",
  photo: "photorealistic photograph, natural light, sharp focus, high detail",
  illustration: "digital illustration, clean lines, rich color",
  anime: "anime style, cel shading, vibrant colors",
  "3d": "stylized 3D animated film still, cartoon character with expressive eyes and rounded shapes, smooth shading, soft global illumination, Pixar-style render",
  watercolor: "watercolor painting, soft washes, paper texture",
  pixel: "pixel art, 16-bit, crisp pixels"
};

function mimeOf(b64) {
  if (b64.startsWith("iVBOR")) return "image/png";
  if (b64.startsWith("UklGR")) return "image/webp";
  return "image/jpeg";
}

/* NVIDIA genai models answer in one of two shapes:
   { artifacts: [{ base64, finishReason, seed }] }  (FLUX, SDXL)
   { image: "<base64>", finish_reason, seed }        (SD 3.x)          */
function pickImage(data) {
  if (data && Array.isArray(data.artifacts) && data.artifacts[0]) {
    const a = data.artifacts[0];
    return { b64: a.base64 || "", finish: a.finishReason || "", seed: a.seed };
  }
  if (data && typeof data.image === "string") {
    return { b64: data.image, finish: data.finish_reason || "", seed: data.seed };
  }
  return { b64: "", finish: "", seed: null };
}

/* -> { status, body } */
async function generate(body, authHeader) {
  const key = shared.getApiKey();
  if (!key) {
    return { status: 500, body: { error: { message: "NVIDIA_API_KEY is not configured on the server." } } };
  }

  const who = await shared.identify(authHeader);
  if (!who.ok) return { status: who.status, body: { error: who.error } };
  const account = who.account;

  if (!PLANS.canUseSpace(account.plan, "images")) {
    const need = PLANS.cheapestFor("space", "images");
    return { status: 403, body: { error: {
      message: "Images is included with " + PLANS.PLANS[need].label + " and above.",
      code: "plan_required", plan: need
    } } };
  }

  const prompt = String((body && body.prompt) || "").trim().slice(0, MAX_PROMPT);
  if (!prompt) return { status: 400, body: { error: { message: "Describe the image you want.", code: "bad_prompt" } } };
  const aspect = Object.prototype.hasOwnProperty.call(SIZES, body.aspect) ? body.aspect : "1:1";
  const style = Object.prototype.hasOwnProperty.call(STYLES, body.style) ? body.style : "none";
  const seed = Number.isInteger(body.seed) && body.seed >= 0 && body.seed < 4294967296 ? body.seed : Math.floor(Math.random() * 4294967295);

  if (!account.local) {
    const cost = PLANS.costOf(COST_KEY);
    const used = await shared.usageHit(account.token, cost);
    const limit = PLANS.PLANS[account.plan].daily;
    if (used !== null && used - cost >= limit) {
      return { status: 429, body: { error: {
        message: "You've used today's limit on your " + PLANS.PLANS[account.plan].label +
          " plan. Each image uses " + cost + " units. Your limit resets at 00:00 UTC.",
        code: "usage_limit", limit: limit, resetsAt: PLANS.nextReset(), plan: account.plan
      } } };
    }
  }

  const size = SIZES[aspect];
  const fullPrompt = STYLES[style] ? prompt + ". " + STYLES[style] : prompt;
  /* Vercel stops the function at 60 s. Each call gets what's left of a
     52 s budget, so a slow upstream ends in a clear "busy" message
     instead of the platform killing the request. */
  const started = Date.now();
  const BUDGET_MS = 52000;
  const call = function (model, body, capMs) {
    const left = Math.max(1000, Math.min(capMs || BUDGET_MS, BUDGET_MS - (Date.now() - started)));
    return fetch(GENAI_BASE + model, {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(left)
    });
  };
  let r = null;
  let text = "";
  let usedSeed = seed;
  /* squares: klein first (its schema rejects unknown fields, so no seed) */
  if (aspect === "1:1" && FAST_MODEL) {
    try {
      /* klein gets at most 25 s, so schnell still has time if it fails */
      r = await call(FAST_MODEL, { prompt: fullPrompt, width: 1024, height: 1024, steps: 4, cfg_scale: 1 }, 25000);
      text = await r.text();
      if (!r.ok || /"finishReason"\s*:\s*"ERROR"/.test(text)) {
        console.warn("[lumina] fast image model " + r.status + ", falling back: " + text.slice(0, 200));
        r = null;
      } else {
        usedSeed = null;
      }
    } catch (e) {
      console.warn("[lumina] fast image model failed: " + (e && e.name === "TimeoutError" ? "timed out" : e && e.message));
      r = null;
    }
  }
  if (!r) {
    try {
      r = await call(IMAGE_MODEL, { prompt: fullPrompt, width: size[0], height: size[1], seed: seed, steps: 4 });
      text = await r.text();
    } catch (e) {
      const slow = e && (e.name === "TimeoutError" || e.name === "AbortError");
      console.warn("[lumina] image model " + (slow ? "timed out" : "unreachable: " + (e && e.message)));
      await shared.settle(shared.reportError({ name: slow ? "UpstreamTimeout" : "UpstreamUnreachable", message: IMAGE_MODEL + (slow ? " timed out" : " unreachable: " + (e && e.message)) }, "images:upstream"));
      return { status: slow ? 504 : 502, body: { error: {
        message: slow ? "The image service is slow right now. Try again in a moment." : "Could not reach the image service. Try again in a moment.",
        code: "upstream_error"
      } } };
    }
  }
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  if (!r.ok) {
    console.warn("[lumina] image upstream " + r.status + ": " + text.slice(0, 300));
    await shared.settle(shared.reportError({ name: "UpstreamError", message: "image model returned " + r.status }, "images:upstream"));
    const busy = r.status === 429 || r.status === 503;
    return { status: 502, body: { error: {
      message: busy ? "The image service is busy. Try again in a moment." : "Image generation failed (" + r.status + "). Try again.",
      code: "upstream_error"
    } } };
  }
  const img = pickImage(data);
  if (/filter/i.test(img.finish)) {
    return { status: 422, body: { error: { message: "That prompt was blocked by the safety filter. Try describing it differently.", code: "content_filtered" } } };
  }
  if (!img.b64) {
    return { status: 502, body: { error: { message: "The image service returned no image. Try again.", code: "upstream_error" } } };
  }
  return { status: 200, body: {
    image: "data:" + mimeOf(img.b64) + ";base64," + img.b64,
    width: size[0],
    height: size[1],
    aspect: aspect,
    style: style,
    seed: typeof img.seed === "number" ? img.seed : usedSeed,
    prompt: prompt
  } };
}

module.exports = { generate: generate, SIZES: SIZES, STYLES: STYLES, IMAGE_MODEL: IMAGE_MODEL, FAST_MODEL: FAST_MODEL };
