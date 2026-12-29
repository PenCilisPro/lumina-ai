/* Lumina AI — looking things up on the web: when to, what for, and where.

   Every model's own knowledge stops months before today, so recent facts
   come from here. Two ways in:
     - autoQuery() reads the message and says what to look up, or "" for
       plain chat. It runs on the server, so every app gets it, also ones
       that were installed before it existed.
     - TOOL lets the model ask for a search itself, for what autoQuery
       can't tell from the words (server/shared.js runs it).

   Where: services that answer servers for free and without a key, one
   after the other. DuckDuckGo's page, used until 2026-12-23, answers 403 to
   anything on Vercel, so every search there came back empty.

   What leaves: the search words only, never the account or the chat, with
   e-mail addresses, links and long numbers taken out.                  */
"use strict";

const MAX_RESULTS = 6;
const CACHE_MS = 10 * 60 * 1000;     /* the same question again, or the next step of the Code agent */
const CACHE_MAX = 200;

/* ---------------- results ---------------- */

function isPublicHttpUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return false;
    if (/^(127|10)\./.test(h)) return false;
    if (/^192\.168\./.test(h)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (/^169\.254\./.test(h)) return false;
    if (/^0\.0\.0\.0$/.test(h) || h.charAt(0) === "[") return false;
    return true;
  } catch (e) {
    return false;
  }
}

/* Page text to something short a model can read: no pictures, bare link
   text, no blank lines. The first results matter most and get more room. */
function tidy(text, max) {
  const s = String(text || "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]{1,80}>/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  return s.length > max ? s.slice(0, max).toWellFormed() + "…" : s;
}
function clean(list) {
  return list.filter(function (r) { return r && r.title && isPublicHttpUrl(r.url); }).slice(0, MAX_RESULTS).map(function (r, i) {
    const date = /^\d{4}-\d\d-\d\d/.exec(String(r.date || ""));
    return { title: tidy(r.title, 160).replace(/\n/g, " "), url: String(r.url), snippet: tidy(r.text, i < 2 ? 1500 : 700), date: date ? date[0] : "" };
  });
}

/* ---------------- the services ---------------- */

/* One call to a hosted search tool (MCP over HTTP: a JSON-RPC message in,
   JSON or a one-message event stream out). */
async function callTool(url, name, args, headers) {
  const res = await fetch(url, {
    method: "POST",
    headers: Object.assign({ "Content-Type": "application/json", "Accept": "application/json, text/event-stream" }, headers || {}),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: name, arguments: args } }),
    signal: AbortSignal.timeout(5000)
  });
  const raw = await res.text();
  if (!res.ok) throw new Error("HTTP " + res.status);
  const line = /^data: ?(\{.*)$/m.exec(raw);
  const result = JSON.parse(line ? line[1] : raw).result;
  const text = result && Array.isArray(result.content) ? result.content.map(function (c) { return c.text || ""; }).join("\n") : "";
  if (!result || result.isError) throw new Error((result && result._meta && Object.keys(result._meta).join(",") || text || "no result").slice(0, 120));
  return text;
}

const SERVICES = [
  { name: "parallel", find: async function (q) {
    const text = await callTool("https://search.parallel.ai/mcp", "web_search", { objective: q, search_queries: [q] });
    return (JSON.parse(text).results || []).map(function (r) {
      return { title: r.title, url: r.url, date: r.publish_date, text: (r.excerpts || []).join("\n") };
    });
  } },
  /* EXA_API_KEY is optional: Exa answers without one too, just fewer times */
  { name: "exa", find: async function (q) {
    const text = await callTool("https://mcp.exa.ai/mcp", "web_search_exa", { query: q, objective: "Answer with current facts: " + q, numResults: MAX_RESULTS },
      process.env.EXA_API_KEY ? { "x-api-key": process.env.EXA_API_KEY } : null);
    return text.split(/\n---\n+(?=Title: )/).map(function (b) {
      const f = function (k) { const m = new RegExp("^" + k + ": (.*)$", "m").exec(b); return m && m[1] !== "N/A" ? m[1].trim() : ""; };
      return { title: f("Title"), url: f("URL"), date: f("Published"), text: b.split(/^(?:Highlights|Text):/m)[1] };
    });
  } },
  { name: "wikipedia", find: async function (q) {
    const u = new URL("https://" + (/[\u0e00-\u0e7f]/.test(q) ? "th" : "en") + ".wikipedia.org/w/api.php");
    u.search = new URLSearchParams({ action: "query", format: "json", generator: "search", gsrsearch: q, gsrlimit: "4",
      prop: "extracts|info", inprop: "url", exintro: "1", explaintext: "1", exlimit: "max", exchars: "900" }).toString();
    const res = await fetch(u, { headers: { "User-Agent": "LuminaAI/1.0 (chat app; web lookups)" }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const pages = Object.values(((await res.json()).query || {}).pages || {});
    return pages.sort(function (a, b) { return a.index - b.index; }).map(function (p) {
      return { title: p.title + " - Wikipedia", url: p.fullurl, date: p.touched, text: p.extract };
    });
  } }
];

const cache = new Map();             /* query -> { at, results } */
const resting = new Map();           /* service -> asked again after this time */

/* -> [{ title, url, snippet, date }], [] when nobody found anything. Never throws. */
async function webSearch(query) {
  const q = cleanQuery(query);
  if (!q) return [];
  const had = cache.get(q);
  if (had && Date.now() - had.at < CACHE_MS) return had.results;
  const ready = SERVICES.filter(function (s) { return !(resting.get(s.name) > Date.now()); });
  for (const s of ready.length ? ready : SERVICES) {
    try {
      const results = clean(await s.find(q));
      if (!results.length) continue;
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(q, { at: Date.now(), results: results });
      return results;
    } catch (e) {
      /* the words that were looked up stay out of the log */
      console.warn("[lumina] web search: " + s.name + " " + (e && e.message));
      resting.set(s.name, Date.now() + 60000);
    }
  }
  return [];
}
function reset() { cache.clear(); resting.clear(); }

/* ---------------- what to look up ---------------- */

function cleanQuery(text) {
  return String(text || "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\S+@\S+\.\S+/g, " ")
    .replace(/(\d{4}[ -]){3}\d{4}|(\+\d{1,3}[ .-]?|(?<!\d)0)\d{1,2}[ .-]?\d{3}[ .-]?\d{3,4}(?!\d)|(?<!\d)\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)/g, " ")
    .replace(/\d[\d-]{7,}\d/g, function (m) { return m.replace(/-/g, "").length >= 9 ? " " : m; })
    .replace(/\s+/g, " ").trim().slice(0, 300).toWellFormed();
}

/* \b doesn't work next to Thai letters, which have no spaces between words */
const ASKS = /\b(search (the web|online|for|it|up)|web ?search|look(ing)? (it|this|that|them|him|her) up|look up|google (it|this|that)|check (online|the web|the internet|the news))\b|ค้นหา|เสิร์ช|เซิร์ช|หาในเน็ต|หาข้อมูล(ให้|หน่อย|ล่าสุด)|หาให้หน่อย|เช็ค(ให้หน่อย|ข่าว|ในเน็ต)/i;
/* only the ask, nothing to look for: it means the message before */
const ONLY_ASK = /^(ok(ay)?|yes|yeah|yep|sure|please|pls|can you|could you|just|then|and|,|\.|!|\?|\s|look (it|this|that) up|look up|search (it|for it|online|the web|it up)|google (it|this|that)|check online|for me|ค้นหา|เสิร์ช|เซิร์ช|หาให้หน่อย|หาในเน็ต|ให้หน่อย|เลย|ครับ|ค่ะ|คะ|นะ|หน่อย|ได้|ใช่|โอเค)+$/i;

const QUESTION = /\?|^\s*(hey |hi |so |ok |lumi,? |lumina,? )?(who|what|when|where|which|how|is|are|was|were|did|does|do|has|have|will|can|could|any|give|tell|show|list|compare|explain)\b|\b(who|what|which)('?s| is| are)\b|ใคร|อะไร|เมื่อไ|เมื่อใด|ที่ไหน|เท่าไ|กี่|ไหม|มั้ย|มัย|หรือยัง|รึยัง|หรือเปล่า|ไหน|ยังไง|อย่างไร|คือ|บ้าง|บอก|ขอ/i;

/* about the person themselves, or small talk: theirs, not the web's */
const PERSONAL = /\b(my|mine|our|i feel|i'?m|i am|i was|i've|i have|i think|should i|do i|am i|can i|did i|how are (you|u)|how'?s it going|what'?s up|your (day|name|favou?rite)|(how|what) about (you|me|us)|are you|do you (like|feel|think|remember|want)|who are you|who made you|who am i)\b|ของ(ฉัน|ผม|เรา|หนู|กู)|(ฉัน|ผม|หนู|กู)(รู้สึก|เป็น|ควร|เคย|กำลัง|อยาก|ไม่|จะ)|แฟน(ฉัน|ผม|เรา|หนู)|(แม่|พ่อ|เพื่อน|พี่|น้อง)(ฉัน|ผม|เรา|หนู)|คุณ(คือใคร|เป็นใคร|ชื่อ|สบายดี|รู้สึก|ชอบ)|เธอ(คือใคร|เป็นใคร|ชื่อ|สบายดี|ชอบ)|สบายดี(ไหม|มั้ย)|ทำอะไรอยู่/i;
/* work on words or code they give: nothing to look up unless they say so */
const MAKE = /^\s*(please |pls |can you |could you |help me )*(write|rewrite|draft|compose|translate|proofread|fix|debug|refactor|summari[sz]e|paraphrase|imagine|pretend|role ?play|continue|solve|calculate|convert|make (me )?(a|an|the|this|it)|build|create|design|generate|implement|add|remove|change|refactor|remind)\b|^\s*(ช่วย)?(เขียน|แต่ง|แปล|แก้|สรุป|คำนวณ|เรียบเรียง|สร้าง|ทำเว็บ|ทำแอป|เพิ่ม|เตือน)|```|\b(story|poem|essay|lyrics|haiku) (about|on)\b/i;

/* things that carry a version: their makers bring out new ones all the time */
const PRODUCT = /\b(gpt|o\d|chatgpt|claude|sonnet|opus|haiku|fable|gemini|gemma|llama|grok|deepseek|qwen|mistral|kimi|glm|minimax|nemotron|iphone|ipad|airpods|apple watch|ios|ipados|macos|android|pixel|galaxy|windows|playstation|ps|xbox|rtx|switch|gta|python|node|react|next\.?js|typescript|swift|rust)[\s-]?v?\d/i;
const VERSIONED = /\b[A-Z][A-Za-z]{2,}[ -]v?\d+\.\d+\b/;
/* facts that change from day to day */
const LIVE = /\b(news|headlines?|weather|forecast|stock price|share price|exchange rate|bitcoin|crypto price|price of|how much (is|are|does|do)\b(?!\s*[\d(])|release date|released|came out|come out|coming out|out yet|announced|launch(ed|es|ing)|benchmarks?|leaderboard|who won|final score|scoreline|the score|standings|league table|fixtures?|line-?up|transfer(red)?( news| fee| window)|top scorer|box office|still alive|passed away|poll(s|ing) (numbers|results?)|election|world cup|olympics|champions league|premier league|ballon d'?or|super bowl|grammys?|oscars?)\b|ข่าว|อากาศ(วันนี้|พรุ่งนี้|เป็น)|พยากรณ์|ราคา|กี่บาท|ค่าเงิน|หุ้น|เปิดตัว|วางขาย|ออกแล้ว|ออกหรือยัง|ออกเมื่อไ|มีหรือยัง|ผลบอล|ผลการแข่ง|ใครชนะ|ใครได้แชมป์|ตารางคะแนน|บอลโลก|บัลลงดอร์|พรีเมียร์ลีก|แชมเปียนส์ลีก|แชมเปี้ยนส์ลีก|ย้ายทีม|ย้ายไป|เลือกตั้ง|เสียชีวิต/i;
/* who holds a post, which changes hands */
const ROLE = /\b(president|prime minister|pm of|premier|king|queen|monarch|pope|chancellor|governor|mayor|minister|secretary|ceo|cto|cfo|chair(man|woman|person)?|founder|owner|owns|head coach|coach|manager|captain|champions?|world record|record holder|richest|tallest|fastest|play(s|ing)? for|club)\b|นายก|ประธานาธิบดี|รัฐมนตรี|ผู้ว่า|ซีอีโอ|ประธานบริษัท|เจ้าของ|โค้ช|ผู้จัดการทีม|กัปตัน|แชมป์|สถิติโลก|รวยที่สุด|อยู่ทีม|เล่นให้/i;
const WHO = /\bwho('?s|s| is| are| was| won| owns| runs| leads)\b|ใครคือ|คือใคร|ใครเป็น|ใครได้/i;
const RECENT = /\b(now|nowadays|right now|current(ly)?|today|tonight|yesterday|this (week|month|year|season|weekend)|last (night|week|weekend|month)|latest|newest|recent(ly)?|most recent|up[- ]to[- ]date|so far|these days|as of|upcoming|next (season|year|month)|anymore|new (model|version|phone|update|album|movie|film|season|game|law|rules?))\b|ล่าสุด|ตอนนี้|ปัจจุบัน|วันนี้|เมื่อวาน|เมื่อคืน|พรุ่งนี้|สัปดาห์นี้|อาทิตย์นี้|เดือนนี้|ปีนี้|ฤดูกาลนี้|ช่วงนี้|เร็วๆ ?นี้|รุ่นใหม่|ตัวใหม่|อัปเดต|อัพเดต/i;
const CLOCK = /\b(what|which) (time|day|date|year|month) is\b|\bwhat'?s (the )?(time|date|day)\b|วันนี้วัน(ที่|อะไร)|กี่โมง/i;
/* asked what or who something with a name of its own is ("Claude Duet",
   "OpenAI"): it may be newer than the model, which then says it doesn't exist */
const NAME = "(?:[A-Z][\\w.'-]*(?: (?:of |the |de )?[A-Z0-9][\\w.'-]*)+|[A-Z][a-z0-9]+[A-Z]\\w*)";
const NAMED = new RegExp("(?:[Tt]ell me (?:more |something )?about|[Ww]hat(?:['’]?s| is| are| does)|[Ww]ho(?:['’]?s| is)|[Kk]now(?: about| of)?|[Hh]eard (?:of|about)|[Ii]nfo(?:rmation)? (?:on|about)|[Ee]xplain|เกี่ยวกับ|รู้จัก) ?(?:the |an? )?" + NAME + "|" + NAME + " ?(?:คือ|เป็นใคร|เป็นอะไร)");
/* the same typed in small letters: Flash, the quickest model, makes something
   up for these instead of searching, whatever it is told */
const ABOUT = /\b(tell me (more |something )?about|(have you |ever )heard (of|about)|do (you|u) know( about)?|who (sings?|sang|made|makes|wrote|directed|plays?|played|invented|founded|created|voices?))\b(?!\s+(yourself|you|u|me|it|that|this|how|why|what|if)\b)|[a-z][a-z0-9 .'-]{2,}\s*(คืออะไร|คือใคร|คือ\s*$)|รู้จัก/i;
/* carries on from the message before */
const FOLLOW = /^\s*(and|what about|how about|or|also|then|แล้ว|ส่วน|กับ)\b|^\s*(แล้ว|ส่วน)/i;

/* "2026" or "2569", from last year on */
function recentYear(t, now) {
  const y = now.getUTCFullYear();
  return (t.match(/(?<!\d)(20\d\d|25\d\d)(?!\d)/g) || []).some(function (n) { n = Number(n); if (n >= 2500) n -= 543; return n >= y - 1 && n <= y + 2; });
}

/* code: a step of the Code agent, where "add a news page" is work and only new
   versions of things are worth a look */
function worthALook(t, now, code) {
  if (t.length < 4) return false;
  if (ASKS.test(t)) return true;
  if (code) return t.length <= 600 && RECENT.test(t) && (PRODUCT.test(t) || /\b(versions?|release|docs|documentation|api|library|package|sdk)\b|เวอร์ชัน/i.test(t));
  if (t.length > 600 || CLOCK.test(t)) return false;       /* something pasted in; the date is already known */
  const product = PRODUCT.test(t) || VERSIONED.test(t);
  if (MAKE.test(t)) return product && RECENT.test(t);
  if (product) return true;
  if (PERSONAL.test(t)) return false;
  if (LIVE.test(t)) return true;
  if (!QUESTION.test(t)) return t.length < 80 && /\b(latest|newest)\b|ล่าสุด/i.test(t);
  return NAMED.test(t) || ABOUT.test(t) || ROLE.test(t) || WHO.test(t) || RECENT.test(t) || recentYear(t, now);
}

/* texts: what the person said, oldest first (their last few messages).
   -> the words to look up, or "" when the message needs no search. */
function autoQuery(texts, opts) {
  const now = opts && opts.now || new Date(), code = !!(opts && opts.code);
  const said = texts.map(function (x) { return String(x || "").trim(); });
  const t = said.pop() || "", before = said.pop() || "";
  if (/^<tool_result\b/.test(t)) return "";
  if (ONLY_ASK.test(t) && ASKS.test(t)) return cleanQuery(before);
  if (worthALook(t, now, code)) return cleanQuery(FOLLOW.test(t) && t.length < 80 ? before + " " + t : t);
  if (FOLLOW.test(t) && t.length < 80 && !PERSONAL.test(t) && before.length < 200 && worthALook(before, now, code)) return cleanQuery(before + " " + t);
  return "";
}
/* a search that was asked for (the switch, or an app's own check): always
   something, and "look it up" still means the message before */
function askedQuery(texts) {
  const t = String(texts[texts.length - 1] || "").trim();
  const before = texts.length > 1 && t.length < 60 && ONLY_ASK.test(t) ? cleanQuery(texts[texts.length - 2]) : "";
  return before || cleanQuery(t);
}

/* "my exam score": Lumina Bot's own word check would look that up */
function isPersonal(text) { return PERSONAL.test(text) && !ASKS.test(text) && !PRODUCT.test(text); }

/* ---------------- the model's own way to ask ---------------- */

const TOOL = { type: "function", function: {
  name: "web_search",
  description: "Search the web. Use it when the answer depends on something recent or that you don't know: news, people's current roles, prices, " +
    "results, new products or versions, or a name you don't recognise. Don't use it for chat, feelings, advice, maths, writing, or things that don't change.",
  parameters: { type: "object", properties: {
    query: { type: "string", description: "What to look up, in a few words. Never include personal details of the user." }
  }, required: ["query"] }
} };

module.exports = { webSearch, autoQuery, askedQuery, isPersonal, cleanQuery, isPublicHttpUrl, TOOL, reset };
