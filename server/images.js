/* ==========================================================================
   Lumina AI — image generation: POST /api/images
   Used by the local dev server (server/server.js) and the Vercel function
   (api/images.js). Same account rules as /api/chat: the caller must be
   signed in, their plan must include the "images" space, and every image
   spends PLANS.COST["lumina-image"] units of the daily budget.

   Upstream: NVIDIA's hosted FLUX.1 [schnell] by default
   (https://ai.api.nvidia.com/v1/genai/<model>). Point it at another
   NVIDIA genai image model with LUMINA_IMAGE_MODEL=vendor/model.
   ========================================================================== */
"use strict";

const shared = require("./shared");
const PLANS = shared.PLANS;

const GENAI_BASE = "https://ai.api.nvidia.com/v1/genai/";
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
  "3d": "3D render, soft studio lighting, octane render",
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
  let r;
  try {
    r = await fetch(GENAI_BASE + IMAGE_MODEL, {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ prompt: fullPrompt, width: size[0], height: size[1], seed: seed, steps: 4 })
    });
  } catch (e) {
    return { status: 502, body: { error: { message: "Could not reach the image service. Try again in a moment." } } };
  }
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  if (!r.ok) {
    console.warn("[lumina] image upstream " + r.status + ": " + text.slice(0, 300));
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
    seed: typeof img.seed === "number" ? img.seed : seed,
    prompt: prompt
  } };
}

module.exports = { generate: generate, SIZES: SIZES, STYLES: STYLES, IMAGE_MODEL: IMAGE_MODEL };
