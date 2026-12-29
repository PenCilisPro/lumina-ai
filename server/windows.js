/* Lumina AI — how much each model really holds.
   NVIDIA's model cards say "up to 1M tokens" for every model Lumina uses, but
   the free service behind them may be set up for less, and nobody writes down
   how much. So the server finds out by itself, from the every-minute tick:

     1. It asks for an answer longer than any window can be. A model that
        checks answers with its limit ("maximum context length is …"), and
        nothing is generated.
     2. It sends a really long made-up text, the longest first, until one gets
        an answer in time. What was accepted is what the apps show and use.

   One model at a time, once a month, and again when a chat is refused for
   being too long. The result is one row in lumina_settings ("<changes> <json>",
   like server/speech-limit.js); GET /api/usage hands it to the apps. Only the
   made-up text is ever sent, never anyone's chat. */
"use strict";
const shared = require("./shared");
const { memory, row } = require("./speech-limit");

const KEY = "model_windows", DAY = 86400000;
const UNKNOWN = 262144;          /* until it's measured: NVIDIA's own setting for running these models */
const MOST = 1048576;
const SIZES = [0.95, 0.5, 0.25, 0.12];   /* of what the model says it holds */
const FRESH_MS = 30 * DAY, GONE_MS = DAY, TRY_MS = 150000, LEASE_MS = 4 * 60000, TRIES = 2;
const KEPT_MS = 5 * 60000;

/* NVIDIA's refusals, in the words of the two servers it runs */
function limitIn(text) {
  const m = /maximum context length (?:is|of) (\d[\d,]*)|max(?:imum)?[_ ](?:model|seq(?:uence)?|position)[_ ]?(?:len(?:gth)?|embeddings)\D{0,20}(\d[\d,]*)|context (?:window|length) (?:is|of) (\d[\d,]*)|max(?:imum)? tokens must not exceed (\d[\d,]*)/i.exec(String(text || ""));
  const n = m ? Number((m[1] || m[2] || m[3] || m[4]).replace(/,/g, "")) : 0;
  return n >= 1000 && n <= 20000000 ? n : 0;
}
const tooLong = function (text) { return /context (?:length|window)|too many (?:input )?tokens|(?:prompt|input)[^.]{0,40}too (?:long|large)/i.test(String(text || "")); };

function parse(value) {
  const at = String(value || "").indexOf(" ");
  try { const s = JSON.parse(String(value).slice(at + 1)); if (s && s.models) return { rev: +String(value).slice(0, at) || 0, models: s.models, busy: s.busy || 0 }; } catch (e) { /* not ours */ }
  return null;
}

let store = null, kept = null, keptAt = 0;
function where() {
  if (!store) store = shared.GATED && shared.serviceKey() ? row(KEY) : memory();
  return store;
}
async function load(now) {
  if (kept && now - keptAt < KEPT_MS) return kept;
  try { kept = parse(await where().get()) || { rev: null, models: {}, busy: 0 }; }
  catch (e) { kept = kept || { rev: null, models: {}, busy: 0 }; }
  keptAt = now;
  return kept;
}
/* false when another server changed it first */
async function save(s) {
  const rev = (s.rev || 0) + 1;
  const ok = await where().put(s.rev, rev + " " + JSON.stringify({ models: s.models, busy: s.busy }));
  kept = ok ? Object.assign({}, s, { rev: rev }) : null;
  keptAt = Date.now();
  return ok ? kept : null;
}

/* `gone`: the free service doesn't offer this model (any more), so nobody is sent to it. Looked at again every day. */
const holds = function (e) { return e && e.gone ? 0 : e && e.window > 0 ? e.window : UNKNOWN; };
const missing = function (why) { return /^(?:404|410) /.test(why || ""); };
const fresh = function (e, now) { return !!(e && e.at) && (e.gone || !missing(e.why)) && now - e.at <= (e.gone ? GONE_MS : FRESH_MS); };
/* model: NVIDIA's name for it */
async function of(model) { return holds((await load(Date.now())).models[model]); }
/* what the apps show: Lumina's id -> tokens, for the first model that is really there */
async function all() {
  const s = await load(Date.now()), out = {};
  Object.keys(shared.MODELS).forEach(function (id) {
    const p = shared.MODELS[id];
    out[id] = holds(s.models[p.id]) || holds(s.models[p.fallbackId]) || UNKNOWN;
  });
  return out;
}

/* a chat was refused: `limit` tokens is all this model takes. Used at once, and measured again. */
async function refused(model, limit) {
  try {
    const s = await load(Date.now()), was = s.models[model];
    if (!limit || (was && was.window <= limit)) return;
    s.models[model] = Object.assign({}, was, { window: limit, at: 0, says: limit, step: 0, tries: 0 });
    await save(s);
  } catch (e) { /* the next one tells us again */ }
}

/* ---------------- measuring ---------------- */

const WORDS = ("river stone market window yellow teacher engine garden winter letter bridge silver music number planet kitchen " +
  "forest ticket shadow doctor summer paper island mirror coffee signal harbor pencil tiger blanket").split(" ");
/* plain made-up lines, a different one each time, about `tokens` long */
function longText(tokens) {
  const lines = [];
  let have = 0, n = 0;
  while (have < tokens) {
    let l = "Note " + (++n) + ":";
    for (let i = 0; i < 12; i++) l += " " + WORDS[(n * 7 + i * i * 3 + n * i) % WORDS.length];
    lines.push(l + ".");
    have += (l.length + 2) / 4.6;             /* measured: these everyday words are 4.6 letters a token */
  }
  return lines.join("\n");
}
const SAMPLES = {
  english: "The library opens at nine on weekdays and stays open until the last reader has gone home. Most people come for the quiet, some for the books, and a few because it is warm. ",
  thai: "ห้องสมุดเปิดเก้าโมงเช้าในวันธรรมดา และปิดเมื่อผู้อ่านคนสุดท้ายกลับบ้าน คนส่วนใหญ่มาเพราะความเงียบ บางคนมาเพราะหนังสือ และมีไม่กี่คนที่มาเพราะที่นี่อบอุ่น ",
  code: "function total(items) {\n  let sum = 0;\n  for (const item of items) {\n    if (item.price > 0) sum += item.price * item.count;\n  }\n  return Math.round(sum * 100) / 100;\n}\n"
};

function call(model, body, signal) {
  return fetch(shared.NVIDIA_BASE + "/chat/completions", {
    method: "POST", signal: signal,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + shared.getApiKey() },
    body: JSON.stringify(Object.assign({ model: model, temperature: 0 }, shared.thinkingFields(model, "off"), body))
  });
}

/* the limit it states, and how many tokens a character is */
async function ask(model) {
  const out = { says: 0, per: {} };
  const user = function (t) { return [{ role: "user", content: t }]; };
  const r = await call(model, { messages: user("Hi"), max_tokens: 9999999 }, AbortSignal.timeout(40000));
  const text = await r.text();
  if (!r.ok) { out.says = limitIn(text); out.why = r.status + " " + text.replace(/\s+/g, " ").slice(0, 200); }
  for (const k of Object.keys(SAMPLES)) {
    try {
      const s = SAMPLES[k].repeat(12), a = await call(model, { messages: user(s), max_tokens: 1 }, AbortSignal.timeout(30000));
      const u = a.ok && (await a.json()).usage;
      if (u && u.prompt_tokens) out.per[k] = Math.round(s.length / u.prompt_tokens * 100) / 100;
    } catch (e) { /* only used to check the weights in js/context.js */ }
  }
  return out;
}

/* one really long message. -> { ok, tokens, ms, read } or { ok: false, why, limit, busy } */
async function attempt(model, tokens) {
  const code = "MANGO-" + (1000 + Math.floor(Math.random() * 9000)), t0 = Date.now();
  const body = {
    stream: true, stream_options: { include_usage: true }, max_tokens: 40,
    messages: [{ role: "user", content: "The code is " + code + ". Remember it.\n\n" + longText(tokens) + "\n\nWhat is the code at the very start of this message? Reply with the code only." }]
  };
  try {
    const r = await call(model, body, AbortSignal.timeout(TRY_MS));
    if (!r.ok) {
      const text = (await r.text()).replace(/\s+/g, " ").slice(0, 300);
      return { ok: false, why: r.status + " " + text, limit: limitIn(text), busy: r.status === 429 || r.status >= 500 };
    }
    let first = 0, said = "", got = 0, buf = "";
    const dec = new TextDecoder();
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      lines.forEach(function (l) {
        if (l.indexOf("data:") !== 0) return;
        let d;
        try { d = JSON.parse(l.slice(5)); } catch (e) { return; }
        const c = d.choices && d.choices[0] && d.choices[0].delta;
        if (c && c.content) { if (!first) first = Date.now() - t0; said += c.content; }
        if (d.usage && d.usage.prompt_tokens) got = d.usage.prompt_tokens;
      });
    }
    if (!first) return { ok: false, why: "no answer", busy: true };
    return { ok: true, tokens: got || tokens, ms: first, read: said.indexOf(code) >= 0 };
  } catch (e) {
    return { ok: false, why: String(e && e.name || e) + " after " + Math.round((Date.now() - t0) / 1000) + " s", busy: true };
  }
}

/* one step for one model: called every minute, usually with nothing to do */
async function tick(clock) {
  const now = (clock || Date.now)();
  if (!shared.getApiKey()) return null;
  kept = null;                                /* the row itself, not a copy */
  let s = await load(now);
  if (s.busy > now) return null;
  const models = Object.keys(shared.MODELS).map(function (k) { return shared.MODELS[k].id; }).filter(function (m, i, a) { return a.indexOf(m) === i; });
  const model = models.find(function (m) { const e = s.models[m]; return !fresh(e, now); });
  if (!model) return null;
  s.busy = now + LEASE_MS;
  s = await save(s);
  if (!s) return null;                        /* another server took it */
  const e = Object.assign({ step: 0, tries: 0 }, s.models[model]);
  if (e.at) { e.at = 0; e.step = 0; e.tries = 0; }          /* `gone` stays until it answers */
  if (!e.step) {
    try {
      const a = await ask(model);
      if (missing(a.why)) {
        if (++e.tries >= TRIES) Object.assign(e, { gone: true, at: now, why: a.why, tries: 0, log: [] });
      } else { delete e.gone; Object.assign(e, a, { step: 1, tries: 0, log: [] }); }
    }
    catch (err) { if (++e.tries >= TRIES) Object.assign(e, { step: 1, tries: 0, says: 0, log: [] }); }
  } else {
    const top = Math.min(e.says || MOST, MOST), size = Math.round(top * SIZES[e.step - 1]);
    const r = await attempt(model, size);
    e.log = (e.log || []).concat(Object.assign({ asked: size }, r)).slice(-8);
    if (missing(r.why)) Object.assign(e, { step: 0, tries: 0 });
    else if (r.ok) Object.assign(e, { window: e.step === 1 ? top : Math.max(r.tokens, UNKNOWN / 2), at: now, ms: r.ms, step: 0, tries: 0 });
    else if (r.limit && r.limit < size) Object.assign(e, { says: r.limit, step: 1, tries: 0 });
    else if (r.busy && ++e.tries < TRIES) { /* the same again next minute */ }
    else if (e.step < SIZES.length) { e.step++; e.tries = 0; }
    else Object.assign(e, { window: e.window || 128000, at: now, step: 0, tries: 0 });   /* down today: what was known, or little */
  }
  s.models[model] = e;
  s.busy = 0;
  await save(s);
  return { model: model, entry: e };
}

module.exports = { of: of, all: all, tick: tick, refused: refused, limitIn: limitIn, tooLong: tooLong, longText: longText, UNKNOWN: UNKNOWN,
  _use: function (st) { store = st; kept = null; } };
