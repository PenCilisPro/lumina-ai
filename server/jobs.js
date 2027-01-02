/* ==========================================================================
   Lumina AI — how a reply starts: an answer, an interview or a checklist
   --------------------------------------------------------------------------
   Like a good assistant, Lumina first decides what a message needs:

     a question or small talk      -> it just answers, as always
     a job that could go many ways -> a few questions to tap, then it stops
     a long job it knows enough of -> a checklist, then the work, part by part

   A small separate call decides (1 to 3 s), and only for messages that sound
   like a job, so everything else starts as fast as before. The blocks are
   then written by this file, not by the model: small models get a format
   wrong about half the time, and one that only has to choose doesn't.

     ```ask       the questions; the reply ends there
     ```steps     the parts of the job. The model writes [[step 2]] right
                  before the work of part 2, and the apps tick a part when its
                  work is there (js/jobs.js, Jobs.swift)

   An app sends `jobs` with a message when it can draw them:
     true                            a chat
     { bot: true }                   a companion in Lumina Bot, who asks in
                                     their own voice
     { steps: [all], left: [3, 4] }  "Keep going": the parts still to do
   Older apps don't send it and never see a block. Not for calls (they'd be
   read aloud), Lumina Code's agent (it has tools for this) or replies that
   aren't streamed.
   ========================================================================== */
"use strict";

const J = require("../js/jobs.js");

const MAX_TOKENS = 8192;              /* a job with parts is long: room for all of them */
const DECIDE_MS = 6000;               /* past this it just answers */

/* Sounds like a job: something to make, plan, write or sort out. Loose on
   purpose (the call decides), but "hi", "why is the sky blue" and "thanks"
   shouldn't wait for it. English and Thai in full; the main verbs of the
   other languages the apps come in. */
const JOB = new RegExp([
  "\\b(?:make|making|plan|planning|write|writing|build|create|design|draft|prepare|organi[sz]e|generate|develop|compose|come up with|put together|set up|help me|need an?|want an?|give me|schedule|itinerary|trip|essay|report|presentation|slides?|speech|script|story|website|web ?page|app|game|logo|resume|cv|cover letter|lesson|study|workout|diet|menu|recipe|budget|ideas?|strategy|roadmap|compare|guide|course|party|event|business)\\b",
  "ช่วย|ทำ|เขียน|วางแผน|แผน|สร้าง|ออกแบบ|คิด|จัด|เตรียม|แต่ง|ร่าง|ขอ|อยากได้|อยากทำ|สคริปต์|สคริป|เรียงความ|รายงาน|พรีเซนต์|สไลด์|เว็บ|แอป|เกม|ทริป|เที่ยว|ตาราง|เมนู|ไอเดีย|สรุป|เปรียบเทียบ|ติว",
  "\\b(?:haz|hacer|crea|crear|escribe|escribir|planea|planifica|diseña|prepara|organiza|ayúdame|fais|faire|crée|créer|écris|écrire|planifie|conçois|prépare|aide-moi|mach|mache|erstell|erstelle|schreib|schreibe|plane|entwirf|hilf mir|crea|scrivi|pianifica|progetta|aiutami|crie|criar|escreva|planeje|projete|ajude-me|me ajuda|buat|buatkan|tulis|tuliskan|rencanakan|rancang|bantu|yap|yaz|oluştur|planla|tasarla|hazırla|yardım et|zrób|napisz|stwórz|zaplanuj|zaprojektuj|przygotuj|pomóż|viết|làm|tạo|lên kế hoạch|thiết kế|giúp|soạn)(?![\\p{L}])",
  "сделай|напиши|создай|составь|спланируй|придумай|подготовь|помоги|разработай|作って|作成|書いて|計画|考えて|デザイン|手伝って|만들어|써 ?줘|작성|계획|디자인|도와|짜 ?줘|做|写|制作|计划|规划|设计|帮我|创建|准备|策划|बनाओ|बनाइए|बना दो|लिखो|लिखिए|योजना|मदद|तैयार|বানাও|বানিয়ে|লিখে|লেখো|পরিকল্পনা|তৈরি|সাহায্য"
].join("|"), "iu");

/* "just do it": then it isn't asked, whatever the deciding model would like */
const NO_QUESTIONS = /\b(?:no|without|skip(?: the)?|don'?t ask(?: me)?(?: any)?|stop asking(?: me)?) (?:more |any |further |follow[- ]?up )?questions?\b|\bdon'?t ask\b|\bjust (?:do|write|make|build|start|go|give)\b|\b(?:your choice|you (?:choose|decide|pick))\b|\bsurprise me\b|ไม่ต้องถาม|อย่าถาม|ห้ามถาม|ทำ(?:มา)?เลย|จัดมาเลย|คิดให้เลย|เลือกให้เลย|แล้วแต่(?:เธอ|คุณ|นาย|แก)/i;
const INTERVIEW = /\binterview me\b|\bask me (?:some |a few |any )?questions\b|สัมภาษณ์(?:ฉัน|ผม|หนู|เรา)|ถาม(?:ฉัน|ผม|หนู|เรา)ก่อน/i;

const DECIDE =
  "You don't answer the user. You decide how their assistant should start on their latest message, and reply with exactly one of these three, and nothing else.\n\n" +
  "1) ANSWER\n" +
  "Most messages: questions, facts, explanations, chat, feelings, opinions, translations, maths, fixing or editing something, one short piece of writing (an email, a caption, a paragraph, a function).\n\n" +
  "2) ASK\n" +
  "They want something made, planned, designed or written, and it could turn out very differently depending on things only they know, and they didn't say them. Write the word ASK, one short friendly sentence on the same line, then 2 to 4 questions:\n" +
  "ASK Happy to. A few quick questions first.\n" +
  "Q: What is the poster for?\n- A school event\n- A shop: needs prices and opening hours\n- My room\n" +
  "Q: Which colours do you like? (pick any)\n- Bright\n- Pastel\n- Black and white\n" +
  "Each question has 2 to 4 short answers that would lead to a different result. \": \" after an answer adds a few words. \"(pick any)\" means several answers are fine. Never write an \"Other\" answer. " +
  "Ask about this job, not the poster. Ask only what would change the result most, and nothing the chat already says.\n\n" +
  "3) STEPS\n" +
  "They want a job with 3 or more parts (a plan for several days, a long document or script, a study guide, a website, a comparison of several things), and they said enough to start, or they don't want questions, or they have just answered them. Write the word STEPS, then the parts of the finished result in order, 3 to 8 of them, 2 to 6 words each:\n" +
  "STEPS\n- Main message and headline\n- Layout and colours\n- Text for each section\n\n" +
  "Those are the parts of a poster. Name the parts of this job, never these.\n\n" +
  "Two missing details that matter mean ASK. If they gave the details, or can be given something good without them, it's STEPS for a job with parts and ANSWER for anything short.\n" +
  "Write in the language of their latest message, but keep ASK, STEPS, ANSWER, Q: and (pick any) as they are.";

const CLIP = 1600, KEEP = 8;
function textOf(m) {
  return Array.isArray(m && m.content)
    ? m.content.map(function (p) { return p && p.type === "text" ? p.text : p && p.type === "image_url" ? "[a picture]" : ""; }).filter(Boolean).join(" ")
    : String((m && m.content) || "");
}
function clip(s) { return s.length > CLIP ? s.slice(0, CLIP - 400) + "\n[… cut …]\n" + s.slice(-400) : s; }

/* Where the chat stands.
   -> { last, answered, mayAsk, going }
   going: the steps of a job the reply is in the middle of (its own tool ran,
   or the server picked a cut-off reply up again), or null */
function turn(messages, carryOn) {
  const list = (messages || []).filter(function (m) { return m && m.role !== "system"; });
  const last = list[list.length - 1], said = textOf(last);
  if (!last) return { last: "", answered: false, mayAsk: false, going: null };
  if (last.role !== "user" || (carryOn && said === carryOn)) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === "user" && !(carryOn && textOf(list[i]) === carryOn)) break;
      const got = list[i].role === "assistant" ? J.stepsIn(textOf(list[i])) : null;
      if (got) return { last: said, answered: false, mayAsk: false, going: got };
    }
    return { last: said, answered: false, mayAsk: false, going: [] };
  }
  let before = null;
  for (let i = list.length - 2; i >= 0 && !before; i--) if (list[i].role === "assistant") before = list[i];
  const answered = !!before && /```ask\b/.test(textOf(before));
  return { last: said, answered: answered, mayAsk: !answered && !NO_QUESTIONS.test(said), going: null };
}

/* is the deciding call worth it for this message? */
function soundsLikeJob(t) {
  const s = t.last.trim();
  return t.answered || INTERVIEW.test(s) || (s.length >= (/[^\x00-\u024f]/.test(s) ? 4 : 8) && JOB.test(s.slice(0, 4000)));
}

/* The language to ask in, when the letters give it away. The rules above are
   in English, and without this the questions often came back in English. */
const LETTERS = [
  ["Thai", /[\u0e00-\u0e7f]/g], ["Japanese", /[\u3040-\u30ff]/g, 0.1], ["Korean", /[\uac00-\ud7af]/g], ["Chinese", /[\u4e00-\u9fff]/g],
  ["Bengali", /[\u0980-\u09ff]/g], ["", /[\u0900-\u097f]/g], ["", /[\u0600-\u06ff]/g], ["", /[\u0400-\u04ff]/g]
];
function language(said) {
  const all = (said.match(/[\p{L}\p{M}]/gu) || []).length;
  const hit = LETTERS.find(function (l) { return (said.match(l[1]) || []).length > all * (l[2] || 0.3); });
  return hit ? { name: hit[0] || "the language they write in, not English", letters: hit[1] } : null;
}
/* written without one letter of the user's own: they may not be able to read it */
function foreign(d, lang) { return !!lang && d.kind !== "answer" && !(d.text || d.steps.join(" ")).match(lang.letters); }

function decideMessages(messages, t, bot) {
  const list = (messages || []).filter(function (m) { return m && (m.role === "user" || m.role === "assistant"); }).slice(-KEEP);
  const lang = language(t.last);
  const sys = bot ? textOf((messages || []).find(function (m) { return m && m.role === "system"; })).slice(0, 500) : "";
  const notes = [
    bot ? "The assistant is a companion who texts like a friend" + (sys ? " (" + sys + " …)" : "") + ". Most messages are just chat: ANSWER. When you do ASK, write the sentence and the questions the way that friend would text them. In Thai, leave out ครับ and ค่ะ." : "",
    t.answered ? "They have just answered the questions. Don't ASK again: choose STEPS or ANSWER." : "",
    !t.answered && !t.mayAsk ? "They don't want questions. Never choose ASK." : "",
    INTERVIEW.test(t.last) && t.mayAsk ? "They asked to be interviewed: choose ASK." : "",
    lang ? "Write the sentence, the questions, the answers and the steps in " + lang.name + "." : ""
  ].filter(Boolean).join("\n");
  return [
    { role: "system", content: DECIDE },
    { role: "user", content: "The chat so far:\n\n" + list.map(function (m) { return (m.role === "user" ? "USER: " : "ASSISTANT: ") + clip(textOf(m)); }).join("\n\n") +
      "\n\n" + (notes ? notes + "\n" : "") + "Reply with ANSWER, ASK … or STEPS …" }
  ];
}

/* what the deciding model wrote -> { kind: "answer" } | { kind: "ask", text } | { kind: "steps", steps } */
function readDecision(raw, t) {
  const s = String(raw || "").replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```\w*/g, "").trim();
  const m = /^\W*(ASK|STEPS|ANSWER)\b[ \t]*[:.]?[ \t]*([^\n]*)\n?([\s\S]*)$/i.exec(s);
  const kind = m ? m[1].toUpperCase() : "";
  if (kind === "ASK" && t.mayAsk) {
    const q = J.questions(m[3]).filter(function (x) { return x.options.length >= 2; }).slice(0, 4);
    if (q.length) return { kind: "ask", text: J.write(m[2].trim(), q) };
  }
  if (kind === "STEPS") {
    const list = J.titles((m[2].trim() ? "- " + m[2].trim() + "\n" : "") + m[3]).slice(0, 8);
    if (list.length >= 3) return { kind: "steps", steps: list };
  }
  return { kind: "answer" };
}

/* what the answering model is told once the list is on screen.
   left: the numbers of the parts to do now; begun: it is already under way */
function stepsPrompt(steps, left, begun) {
  const nums = left && left.length ? left : steps.map(function (s, i) { return i + 1; });
  const marks = nums.map(function (n) { return "[[step " + n + "]]"; }).join(", ");
  const all = nums.length === steps.length;
  return "THIS REPLY HAS A CHECKLIST\n" +
    "The user already sees this checklist with your reply:\n" + steps.map(function (s, i) { return (i + 1) + ". " + s; }).join("\n") + "\n" +
    (begun ? "You have already started. Carry on with the parts that are left, in this order. "
      : all ? "Do every part now, in this order, in this one reply. " : "The other parts are done. Do only what is left now: " + nums.map(function (n) { return n + ". " + steps[n - 1]; }).join("; ") + ". ") +
    "Right before the work of each part, write its marker on a line of its own: " + marks + ". " +
    "Write only the parts themselves, never what you're about to do or what the user asked. " +
    "If the whole job is one file, put all the markers together right before it. " +
    "The app hides the markers and ticks a part once its work is there, so a part without its marker looks like you skipped it. " +
    (begun ? "Don't repeat a marker you already wrote. " : "Start your reply with [[step " + nums[0] + "]]. ") +
    "Don't write the checklist again, don't write ticks, and don't ask anything.";
}

/* { steps, left } sent by "Keep going", cleaned; null when it isn't one */
function keepGoing(jobs) {
  if (!jobs || typeof jobs !== "object" || !Array.isArray(jobs.steps)) return null;
  const steps = jobs.steps.slice(0, 12).map(function (s) { return String(s || "").replace(/[\r\n`[\]]+/g, " ").trim().slice(0, 120); }).filter(Boolean);
  const left = (Array.isArray(jobs.left) ? jobs.left : []).map(Number).filter(function (n, i, a) { return n >= 1 && n <= steps.length && a.indexOf(n) === i; });
  return steps.length >= 2 && left.length ? { steps: steps, left: left } : null;
}

const block = function (steps) { return "```steps\n" + steps.map(function (s) { return "- " + s; }).join("\n") + "\n```\n\n"; };

/* o: { jobs, messages, carryOn, call(messages) -> Promise<text> }
   -> { ask }     the whole reply, already written: send it and stop
      { lead, prompt, begun }   text to put before the model's own, and what to tell it
      null        answer as usual                                            */
async function start(o) {
  if (!o.jobs) return null;
  const t = turn(o.messages, o.carryOn);
  if (t.going) return t.going.length ? { lead: "", prompt: stepsPrompt(t.going, null, true), begun: true } : null;
  const keep = keepGoing(o.jobs);
  if (keep) return { lead: block(keep.steps), prompt: stepsPrompt(keep.steps, keep.left, false) };
  if (!soundsLikeJob(t)) return null;
  const asked = decideMessages(o.messages, t, !!o.jobs.bot), lang = language(t.last);
  let d;
  try {
    const raw = await o.call(asked);
    d = readDecision(raw, t);
    if (foreign(d, lang)) {
      d = readDecision(await o.call(asked.concat([{ role: "assistant", content: raw }, { role: "user", content: "Write exactly that again, in " + lang.name + "." }])), t);
      if (foreign(d, lang)) return null;
    }
  } catch (e) { return null; }
  if (d.kind === "ask") return { ask: d.text };
  if (d.kind === "steps") return { lead: block(d.steps), prompt: stepsPrompt(d.steps, null, false) };
  return null;
}

/* The model reads earlier replies without their blocks and markers, or it
   starts writing its own. begun: the last reply is being carried on. */
function forgetBlocks(messages, begun) {
  let going = -1;
  if (begun) (messages || []).forEach(function (m, i) { if (m && m.role === "assistant" && J.stepsIn(textOf(m))) going = i; });
  return (messages || []).map(function (m, i) {
    if (!m || m.role !== "assistant" || typeof m.content !== "string" || i === going || !/```(?:ask|steps)\b|\[\[\s*(?:step|ขั้น)/i.test(m.content)) return m;
    return Object.assign({}, m, { content: J.plain(m.content) || "(…)" });
  });
}

module.exports = { start: start, forgetBlocks: forgetBlocks, MAX_TOKENS: MAX_TOKENS, DECIDE_MS: DECIDE_MS, _turn: turn, _soundsLikeJob: soundsLikeJob, _readDecision: readDecision, _stepsPrompt: stepsPrompt, _decideMessages: decideMessages, _language: language };
