/* Temporary test (not for merging): does the AI understand misheard words? Fixed inputs only. */
"use strict";
const shared = require("./shared");
const SETS = require("./hear-probe.json");
const CALL = "You are Lumi, a friendly companion in the Lumina Bot app. You're on a voice call right now: the user is talking to you and your reply is read aloud by the phone. Answer in one to three short spoken sentences, written as normal sentences with punctuation on a single line, with no line breaks. No emoji, lists, markdown or links. Sound like someone talking, not reading: short sentences, contractions. Answer in the language the user is speaking now. The phone heard English this time: answer in natural, spoken English.";
async function ask(system, user, model) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(shared.NVIDIA_BASE + "/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + shared.getApiKey() },
      body: JSON.stringify({ model: model, messages: [{ role: "system", content: system }].concat(typeof user === "string" ? [{ role: "user", content: user }] : user), temperature: 0.3, max_tokens: 160, stream: false, chat_template_kwargs: { enable_thinking: false } }) });
    if (r.status === 429 || r.status >= 500) { await new Promise((k) => setTimeout(k, 3000 * (i + 1))); continue; }
    const j = await r.json(); return j.choices ? j.choices[0].message.content : "ERR " + JSON.stringify(j).slice(0, 200);
  }
  return "ERR busy";
}
module.exports = async function (q) {
  const set = SETS[q.get("set") || "a"], note = q.get("note") ? SETS.notes[q.get("note")] : "", from = +q.get("from") || 0, model = SETS.models[q.get("m") || "flash"];
  const list = set.slice(from, from + 14);
  const t = Date.now();
  const out = await Promise.all(list.map(async (x) => ({ heard: x.heard, reply: await ask(q.get("fix") ? SETS.notes.fix : CALL + (note ? " " + note : ""), q.get("alt") && x.alt ? x.heard + "\n(It could also have been: " + x.alt.join(" / ") + ")" : x.heard, model) })));
  return { ms: Date.now() - t, out };
};
