/* POST /api/images: what happens now that NVIDIA took the FLUX models down
   (2026-12-06), and that a picture that wasn't made isn't counted. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load, serve, json } = require("./helpers");

const env = load();
const images = env.handler("images.js");
const inner = globalThis.fetch;
const JPEG = "/9j/4AAQSkZJRg==";
let calls = [];
let upstream = null;

globalThis.fetch = function (input, init) {
  const url = String(input);
  if (!url.startsWith("https://ai.api.nvidia.com/")) return inner(input, init);
  calls.push({ url: url, body: JSON.parse(init.body) });
  return Promise.resolve(upstream(url));
};
test.beforeEach(function () { calls = []; });

async function make(t, token, body) {
  const req = await serve(t, images);
  const r = await req("/api/images", { token: token, body: body });
  return { status: r.status, body: await r.json() };
}

test("FLUX is gone: the backup model makes the picture", async function (t) {
  upstream = function (url) {
    return /cosmos/.test(url) ? json(200, { b64_image: JPEG, seed: 7 }) : json(410, { detail: "Gone" });
  };
  const r = await make(t, "tok-pro", { prompt: "a red fox", aspect: "16:9" });
  assert.equal(r.status, 200);
  assert.equal(r.body.image, "data:image/jpeg;base64," + JPEG);
  const c = calls[calls.length - 1];
  assert.match(c.url, /\/v1\/cosmos\/nvidia\/cosmos3-nano$/);
  assert.equal(c.body.model_mode, "text2image");
  assert.equal(c.body.resolution, "720_16_9");
  assert.equal(env.mock.usage.get("tok-pro"), env.plans.costOf("lumina-image"));
});

test("no image model answers: says so plainly, and costs nothing", async function (t) {
  upstream = function () { return new Response("404 page not found", { status: 404 }); };
  const r = await make(t, "tok-max", { prompt: "a red fox" });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, "image_model_gone");
  assert.match(r.body.error.message, /off for now/);
  assert.equal(env.mock.usage.get("tok-max"), 0);
});
