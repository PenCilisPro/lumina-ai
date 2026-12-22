/* Lumina desktop — Thai text to the sounds its voice reads.
   A port of FastThaiG2P (AWS Labs, Apache-2.0): numbers and signs become
   words, the text is cut into words (PyThaiNLP's newmm, Apache-2.0), and each
   word is looked up in data/th.tsv.gz. On top of that, for chats: English
   words are read the way Thai speakers say them instead of letter by letter,
   and a word that isn't in the list is read by the spelling rules below.   */
"use strict";

const DIGITS = ["ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
const LETTERS = { A: "เอ", B: "บี", C: "ซี", D: "ดี", E: "อี", F: "เอฟ", G: "จี", H: "เอช", I: "ไอ", J: "เจ", K: "เค", L: "แอล", M: "เอ็ม", N: "เอ็น", O: "โอ", P: "พี", Q: "คิว", R: "อาร์", S: "เอส", T: "ที", U: "ยู", V: "วี", W: "ดับเบิลยู", X: "เอ็กซ์", Y: "วาย", Z: "แซด" };
const SHORT = {
  "ม.ค.": "มกราคม", "ก.พ.": "กุมภาพันธ์", "มี.ค.": "มีนาคม", "เม.ย.": "เมษายน", "พ.ค.": "พฤษภาคม", "มิ.ย.": "มิถุนายน",
  "ก.ค.": "กรกฎาคม", "ส.ค.": "สิงหาคม", "ก.ย.": "กันยายน", "ต.ค.": "ตุลาคม", "พ.ย.": "พฤศจิกายน", "ธ.ค.": "ธันวาคม",
  "พ.ศ.": "พุทธศักราช", "ค.ศ.": "คริสต์ศักราช", "น.ส.": "นางสาว", "นส.": "นางสาว", "ดร.": "ด็อกเตอร์",
  "ผศ.": "ผู้ช่วยศาสตราจารย์", "รศ.": "รองศาสตราจารย์", "นพ.": "นายแพทย์", "พญ.": "แพทย์หญิง", "ทพ.": "ทันตแพทย์", "ภก.": "เภสัชกร", "ภญ.": "เภสัชกรหญิง",
  "กทม.": "กรุงเทพมหานคร", "รร.": "โรงเรียน", "ร.ร.": "โรงเรียน", "รพ.": "โรงพยาบาล", "ร.พ.": "โรงพยาบาล", "บจก.": "บริษัทจำกัด", "ฯลฯ": "เป็นต้น",
  "ชม.": "ชั่วโมง", "จ.": "จังหวัด", "อ.": "อำเภอ", "ต.": "ตำบล", "ถ.": "ถนน"
};
const SIGNS = { "%": "เปอร์เซ็นต์", "°C": "องศาเซลเซียส", "°F": "องศาฟาเรนไฮต์", "°": "องศา", "@": " แอท ", "/": " ทับ ", "&": " และ ", "+": " บวก ", "=": " เท่ากับ " };
const UNITS = {
  "km": "กิโลเมตร", "cm": "เซนติเมตร", "mm": "มิลลิเมตร", "ml": "มิลลิลิตร", "kwh": "กิโลวัตต์ชั่วโมง", "kw": "กิโลวัตต์",
  "mb": "เมกะไบต์", "gb": "กิกะไบต์", "tb": "เทราไบต์", "kb": "กิโลไบต์", "mbps": "เมกะบิตต่อวินาที", "kg": "กิโลกรัม", "mg": "มิลลิกรัม",
  "กม.": "กิโลเมตร", "ซม.": "เซนติเมตร", "มม.": "มิลลิเมตร", "ตร.กม.": "ตารางกิโลเมตร", "ตร.ม.": "ตารางเมตร", "ตร.ซม.": "ตารางเซนติเมตร",
  "ตร.มม.": "ตารางมิลลิเมตร", "ตร.ว.": "ตารางวา", "ลบ.ม.": "ลูกบาศก์เมตร", "ลบ.ซม.": "ลูกบาศก์เซนติเมตร", "มล.": "มิลลิลิตร", "กล.": "กิโลลิตร", "กก.": "กิโลกรัม", "มก.": "มิลลิกรัม"
};
/* names and words with a settled Thai reading */
const ENGLISH = {
  thb: "บาท", usd: "ดอลลาร์", eur: "ยูโร", vat: "แวต", pin: "พิน", ram: "แรม", wifi: "ไวไฟ", otp: "โอทีพี", covid: "โควิด", fifa: "ฟีฟ่า",
  line: "ไลน์", facebook: "เฟซบุ๊ก", instagram: "อินสตาแกรม", amazon: "อมาซอน", twitter: "ทวิตเตอร์", google: "กูเกิล", youtube: "ยูทูบ", tiktok: "ติ๊กต็อก",
  gmail: "จีเมล", hotmail: "ฮอตเมล", yahoo: "ยาฮู", outlook: "เอาต์ลุก", email: "อีเมล", mail: "เมล", com: "คอม", net: "เน็ต", org: "ออร์ก", app: "แอป",
  lazada: "ลาซาด้า", shopee: "ช้อปปี้", grab: "แกร็บ", uber: "อูเบอร์", whatsapp: "วอทส์แอป", paypal: "เพย์พาล", promptpay: "พร้อมเพย์", truemoney: "ทรูมันนี่",
  lumina: "ลูมินา", lumi: "ลูมิ", ok: "โอเค"
};
const esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); };
const anyOf = function (o) { return Object.keys(o).sort(function (a, b) { return b.length - a.length; }).map(esc).join("|"); };
const RE = {
  email: /[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  english: new RegExp("(?<![A-Za-z])(" + anyOf(ENGLISH) + ")(?![A-Za-z])", "gi"),
  unit: new RegExp("(?<=\\d)[\\s·]*(" + anyOf(UNITS) + ")(?![A-Za-z])", "gi"),
  sign: new RegExp(anyOf(SIGNS), "g"),
  short: new RegExp("(?<![ก-๙])(" + anyOf(SHORT) + ")", "g"),
  time: /(?<!\d)(\d{1,2})[:.](\d{2})[\s·]*(?:นาฬิกา|น\.)|(?<!\d)(\d{1,2}):(\d{2})(?!\d)/g,
  phone: /\d{2,4}[-.]\d{3,4}[-.]\d{3,4}/g,
  mixed: /[A-Za-z]+-?\d+[-\dA-Za-z]*|\d+-?[A-Za-z]+[-\dA-Za-z]*/g,
  commas: /-?\d{1,3}(?:,\d{3})+(?:\.\d+)?/g,
  number: /-?\d+(?:\.\d+)?/g
};

function spell(s) {
  return s.split("").map(function (c) { return /\d/.test(c) ? DIGITS[+c] : c === "-" ? " " : LETTERS[c.toUpperCase()] || c; }).join("");
}
function whole(s) {
  s = s.replace(/^0+(?=\d)/, "");
  if (s === "0") return "ศูนย์";
  if (s.length > 6) { const low = s.slice(-6); return whole(s.slice(0, -6)) + "ล้าน" + (+low ? whole(low) : ""); }
  const names = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const d = +s[i], place = s.length - 1 - i;
    if (!d) continue;
    if (place === 0) out += d === 1 && s.length > 1 ? "เอ็ด" : DIGITS[d];
    else if (place === 1) out += (d === 1 ? "" : d === 2 ? "ยี่" : DIGITS[d]) + "สิบ";
    else out += DIGITS[d] + names[place];
  }
  return out;
}
function number(s) {
  const minus = s[0] === "-", p = s.replace("-", "").split(".");
  return (minus ? "ลบ" : "") + (p[0].length >= 7 ? spell(p[0]) : whole(p[0])) + (p[1] ? "จุด" + spell(p[1]) : "");
}

/* the time the way people say it: 9:30 is เก้าโมงครึ่ง, 20:00 is สองทุ่ม */
function clock(h, m) {
  const n = function (x) { return x === 2 ? "สอง" : DIGITS[x]; };
  const hour = h === 0 ? "เที่ยงคืน" : h < 6 ? "ตี" + n(h) : h < 12 ? (h < 10 ? n(h) : whole(String(h))) + "โมง" + (h === 6 && !m ? "เช้า" : "") : h === 12 ? "เที่ยง" : h === 13 ? "บ่ายโมง" : h < 16 ? "บ่าย" + n(h - 12) + "โมง" : h < 19 ? n(h - 12) + "โมง" + (m ? "" : "เย็น") : n(h - 18) + "ทุ่ม";
  return hour + (m === 30 ? "ครึ่ง" : m ? whole(String(m)) + "นาที" : "");
}

function normalize(text) {
  return text
    /* the gap around a number or an English word is only how it's written: no pause there */
    .replace(/([ก-๙]) (?=[A-Za-z0-9๐-๙฿$€])/g, "$1·").replace(/([A-Za-z0-9๐-๙%]) (?=[ก-๙])/g, "$1·")
    .replace(/[๐-๙]/g, function (c) { return String(c.charCodeAt(0) - 0xE50); })
    .replace(/ํา/g, "ำ").replace(/เเ/g, "แ")
    .replace(/(?<!\d)5{3,}(?!\d)/g, "ฮ่าฮ่าฮ่า")                    /* 555: Thai laughter */
    .replace(/([ก-ฮะ-์])\1{2,}/g, "$1")                             /* มากกกก */
    .replace(RE.email, function (m) { return m.replace(/[A-Za-z]+|\d|[@._-]/g, function (x) { return { "@": " แอท ", ".": " ดอท ", "-": " ขีด ", "_": " ขีดล่าง " }[x] || ENGLISH[x.toLowerCase()] || spell(x); }); })
    .replace(RE.english, function (m) { return ENGLISH[m.toLowerCase()]; })
    .replace(/฿\s*([\d,.]*\d)/g, "$1บาท").replace(/\$\s*([\d,.]*\d)/g, "$1ดอลลาร์").replace(/€\s*([\d,.]*\d)/g, "$1ยูโร")
    .replace(RE.time, function (m, h, mi, h2, mi2) {
      h = h || h2; mi = mi || mi2;
      return +h < 24 && +mi < 60 ? clock(+h, +mi) : whole(h) + "ทับ" + whole(mi);
    })
    .replace(RE.unit, function (m, u) { return UNITS[u.toLowerCase()] || UNITS[u]; })
    .replace(/(\d)\s*[-–]\s*(?=\d+(?:\.\d+)?(?![\d-]))/g, function (m, d, at, all) { return /\d-\d+-\d/.test(all.slice(Math.max(0, at - 4), at + 12)) ? m : d + "ถึง"; })   /* 3-5 วัน */
    .replace(RE.sign, function (m) { return SIGNS[m]; })
    .replace(RE.phone, function (m) { return m.split(/[-.]/).map(spell).join(" "); })
    .replace(RE.mixed, spell)
    .replace(RE.commas, function (m) { return number(m.replace(/,/g, "")); })
    .replace(RE.number, number)
    .replace(RE.short, function (m) { return SHORT[m]; })
    .replace(/-/g, "·");
}

/* ---------------- words (newmm) ---------------- */

const TCC = new RegExp([
  "เc็ck", "เcctาะk", "เccีtยะk", "เccีtย(?=[เ-ไก-ฮ]|$)k", "เcc็ck", "เcิc์ck", "เcิtck", "เcีtยะ?k", "เcืtอะ?k",
  "เc[ิีุู]tย(?=[เ-ไก-ฮ]|$)k", "เctา?ะ?k", "cัtวะk", "c[ัื]tc[ุิะ]?k", "c[ิุู]์", "c[ะ-ู]tk", "cรรc์", "c็", "ct[ะาำ]?k", "ck",
  "แc็c", "แcc์", "แctะ", "แcc็c", "แccc์", "โctะ", "[เ-ไ]ct", "ก็", "อึ", "หึ"
].join("|").replace(/k/g, "(?:cc?[ูุิ]?[์])?").replace(/c/g, "[ก-ฮ]").replace(/t/g, "[่-๋]?"), "y");
const OTHER = /[-a-zA-Z]+|\d+(?:[,.]\d+)*|[ \t]+|\r?\n|[^฀-๿ \t\r\n]+/y;
const at = function (re, s, i) { re.lastIndex = i; const m = re.exec(s); return m ? m.index + m[0].length : -1; };

function segment(text, has, longest) {
  const n = text.length, ok = new Uint8Array(n + 1), out = [];
  for (let p = 0; p < n;) { const e = at(TCC, text, p); p = e > p ? e : p + 1; ok[p] = 1; }
  const wordsAt = function (i) {
    const r = [];
    for (let l = 1; l <= longest && i + l <= n; l++) if (ok[i + l] && has(text.substr(i, l))) r.push(i + l);
    return r;
  };
  let from = 0, size = 0, graph = new Map(), open = [0];
  while (open.length && open[0] < n) {
    const i = open.shift();
    const ends = wordsAt(i);
    if (ends.length) graph.set(i, ends);
    size += ends.length;
    ends.forEach(function (e) { if (open.indexOf(e) < 0) open.push(e); });
    open.sort(function (a, b) { return a - b; });
    if (open.length === 1) {
      /* everything meets here: the fewest words on the way */
      const goal = open[0], seen = new Set([from]), queue = [[from]];
      let path = null;
      while (queue.length && !path) {
        const q = queue.shift();
        for (const e of graph.get(q[q.length - 1]) || []) {
          if (e === goal) { path = q.concat(e); break; }
          if (!seen.has(e)) { seen.add(e); queue.push(q.concat(e)); }
        }
      }
      for (let k = 1; path && k < path.length; k++) out.push(text.slice(path[k - 1], path[k]));
      from = goal; graph = new Map(); size = 0;
    } else if (!open.length) {
      /* not a known word: skip to where one starts */
      let e = at(OTHER, text, i);
      if (e < 0) {
        e = n;
        for (let p = i + 1; p < n; p++) {
          if (!ok[p]) continue;
          if (at(OTHER, text, p) > 0 || wordsAt(p).some(function (x) { return !/^[ก-ฮ]{0,2}$/.test(text.slice(p, x)); })) { e = p; break; }
        }
      }
      out.push(text.slice(i, e));
      from = e; graph = new Map(); size = 0;
      open = [e];
    }
  }
  return out;
}

/* ---------------- a word that isn't in the list ----------------
   One syllable at a time, by the ordinary spelling rules. Good for names and
   slang; words with silent or hidden vowels come out approximate.        */

const INITIAL = { ก: "k", ข: "kʰ", ฃ: "kʰ", ค: "kʰ", ฅ: "kʰ", ฆ: "kʰ", ง: "ŋ", จ: "ʨ", ฉ: "ʨʰ", ช: "ʨʰ", ฌ: "ʨʰ", ซ: "s", ศ: "s", ษ: "s", ส: "s", ญ: "j", ย: "j", ด: "d", ฎ: "d", ต: "t", ฏ: "t", ฐ: "tʰ", ฑ: "tʰ", ฒ: "tʰ", ถ: "tʰ", ท: "tʰ", ธ: "tʰ", น: "n", ณ: "n", บ: "b", ป: "p", ผ: "pʰ", พ: "pʰ", ภ: "pʰ", ฝ: "f", ฟ: "f", ม: "m", ร: "r", ล: "l", ฬ: "l", ว: "w", ห: "h", ฮ: "h", อ: "ʔ" };
const FINAL = { ง: "ŋ", น: "n", ณ: "n", ญ: "n", ร: "n", ล: "n", ฬ: "n", ม: "m", ย: "j", ว: "w" };
"กขคฆ".split("").forEach(function (c) { FINAL[c] = "k"; });
"จชซฌฎฏฐฑฒดตถทธศษส".split("").forEach(function (c) { FINAL[c] = "t"; });
"บปพฟภ".split("").forEach(function (c) { FINAL[c] = "p"; });
const HIGH = "ขฃฉฐถผฝศษสห", MID = "กจฎฏดตบปอ";
const I = "((?:[กขคตปผพ][รลว]|ห[งญนมยรลว]|[ก-ฮ]))", T = "([่-๋]?)", F = "([ก-ฮ](?![ะ-ฺ็-์า]))?", S = "(?:(?:[ก-ฮ][ิุ]?์)+([ก-ฮ](?![ะ-ฺ็-์า]))?)?";   /* silent letters, and a sound after them (การ์ด) */
/* [spelling, vowel, long?] in the order they are tried */
const SPELLINGS = [
  ["เ" + I + "ี" + T + "ย" + F, "ia", 1], ["เ" + I + "ื" + T + "อ" + F, "ɯa", 1], [I + "ั" + T + "ว", "ua", 1], ["เ" + I + T + "า(?!ะ)", "aw", 0], ["เ" + I + T + "าะ", "ɔ", 0],
  ["เ" + I + "ิ" + T + F, "ɤː", 1], ["เ" + I + T + "อ" + F, "ɤː", 1], ["เ" + I + T + "ย", "ɤːj", 1], ["เ" + I + T + "ะ", "e", 0], ["เ" + I + "็" + T + F, "e", 0], ["เ" + I + T + F, "eː", 1],
  ["แ" + I + T + "ะ", "ɛ", 0], ["แ" + I + "็" + T + F, "ɛ", 0], ["แ" + I + T + F, "ɛː", 1], ["โ" + I + T + "ะ", "o", 0], ["โ" + I + T + F, "oː", 1], ["[ไใ]" + I + T + "ย?", "aj", 0],
  [I + T + "ำ", "am", 0], [I + T + "ะ", "a", 0], [I + "ั" + T + F, "a", 0], [I + T + "า" + F, "aː", 1], [I + "ิ" + T + F, "i", 0], [I + "ี" + T + F, "iː", 1], [I + "ึ" + T + F, "ɯ", 0],
  [I + "ื" + T + "อ", "ɯː", 1], [I + "ื" + T + F, "ɯː", 1], [I + "ุ" + T + F, "u", 0], [I + "ู" + T + F, "uː", 1], [I + "็" + T + "อ" + F, "ɔ", 0], [I + T + "อ" + F, "ɔː", 1], [I + T + "ว" + "([ก-ฮ])", "ua", 1],
  [I + T + "([ก-ฮ])(?![ะ-ฺ็-์า])", "o", 0], [I + T, "a", 0]
].map(function (s) { return { re: new RegExp(s[0] + S, "y"), v: s[1], long: s[2] }; });

function tone(first, mark, long, stop) {
  if (mark === "๊") return "↑";
  if (mark === "๋") return "↗";
  const cls = HIGH.indexOf(first) >= 0 ? "h" : MID.indexOf(first) >= 0 ? "m" : "l";
  if (mark === "่") return cls === "l" ? "↘" : "↓";
  if (mark === "้") return cls === "l" ? "↑" : "↘";
  if (stop) return cls === "l" ? (long ? "↘" : "↑") : "↓";
  return cls === "h" ? "↗" : "→";
}
function sound(word) {
  const out = [];
  for (let i = 0; i < word.length;) {
    let hit = null;
    for (const s of SPELLINGS) { s.re.lastIndex = i; const m = s.re.exec(word); if (m) { hit = { s: s, m: m }; break; } }
    if (!hit) { i++; continue; }
    const c = hit.m[1], end = hit.m[3] || hit.m[4], v = hit.s.v;
    const start = c.length === 1 ? INITIAL[c] : c[0] === "ห" ? INITIAL[c[1]] : INITIAL[c[0]] + INITIAL[c[1]];
    const f = end ? FINAL[end] || "" : "";
    const stop = /^[ktp]$/.test(f) || (!f && !hit.s.long && !/[jwm]$/.test(v));
    out.push(start + v + (f || (stop ? "ʔ" : "")) + tone(c[0], hit.m[2], hit.s.long, stop));
    i += hit.m[0].length;
  }
  return out.join(".");
}

/* ---------------- English words inside Thai ----------------
   from the English word list's sounds to the nearest Thai ones */

const EN_V = { A: "eː", I: "aj", O: "oː", W: "aw", Y: "ɔːj", i: "iː", u: "uː", æ: "ɛː", ɑ: "ɔː", ɔ: "ɔː", ɛ: "e", ɜ: "ɤː", ɪ: "i", ʊ: "u", ʌ: "a", ə: "ɤ", ᵊ: "ɤ", ᵻ: "i", a: "aː" };
const EN_C = { p: "pʰ", t: "tʰ", k: "kʰ", b: "b", d: "d", ɡ: "k", f: "f", v: "w", θ: "t", ð: "d", s: "s", z: "s", ʃ: "ʨʰ", ʒ: "ʨ", ʧ: "ʨʰ", ʤ: "ʨ", h: "h", m: "m", n: "n", ŋ: "ŋ", l: "l", ɹ: "r", ɾ: "t", w: "w", j: "j" };
const EN_F = { p: "p", b: "p", f: "p", v: "p", t: "t", d: "t", θ: "t", ð: "t", s: "t", z: "t", ʃ: "t", ʒ: "t", ʧ: "t", ʤ: "t", ɾ: "t", k: "k", ɡ: "k", m: "m", n: "n", ŋ: "ŋ", l: "n" };
function borrowed(ps) {
  const p = ps.replace(/[ˈˌ]/g, "").replace(/ɜɹ|əɹ/g, "ɜ").split(""), v = [];
  p.forEach(function (c, i) { if (EN_V[c]) v.push(i); });
  if (!v.length) return "";
  const out = [];
  let from = 0;
  v.forEach(function (i, k) {
    const next = k + 1 < v.length ? v[k + 1] : p.length;
    const between = p.slice(i + 1, next).filter(function (c) { return EN_C[c]; });
    const last = k + 1 === v.length;
    /* consonants between two vowels: the last one (or s/t + r, l) starts the next syllable */
    let take = last ? between.length : between.length - (between.length > 1 && /[ɹlwj]/.test(between[between.length - 1]) && !/[mnŋlɹ]/.test(between[between.length - 2]) ? 2 : Math.min(1, between.length));
    const tail = between.slice(0, take).filter(function (c) { return EN_F[c]; });
    const before = p.slice(from, i).filter(function (c) { return EN_C[c]; });
    from = i + 1 + p.slice(i + 1, next).findIndex(function (c, n) { return p.slice(i + 1, i + 1 + n).filter(function (x) { return EN_C[x]; }).length === take; });
    if (from <= i) from = next;
    let head = before.map(function (c, n) { return n && EN_C[c] === "j" ? "j" : EN_C[c]; });
    /* Thai has no s + consonant: สะ- comes before it */
    if (head.length > 1 && head[0] === "s" && !/[lrwj]/.test(head[1])) { out.push("saʔ↓"); head = head.slice(1); head[0] = head[0].replace("ʰ", ""); }
    const vowel = EN_V[p[i]], f = tail.length && !/[jw]$/.test(vowel) ? EN_F[tail[0]] : "";
    const stop = /[ktp]/.test(f), open = !f && !/ː|[jw]$/.test(vowel);
    out.push((head.join("") || "ʔ") + (open ? vowel + "ː" : vowel) + f + (stop ? (/ː/.test(vowel) ? "↓" : "↑") : last && v.length > 1 && !f ? "↘" : "→"));
  });
  return out.join(".");
}

/* dict: Map word -> sounds. english(word) -> its sounds in English, or "".
   -> [sounds of a stretch read in one breath, ...] */
function sounds(text, dict, longest, english) {
  const has = function (w) { return dict.has(w); };
  const read = function (w) {
    if (dict.has(w)) return dict.get(w);
    if (/[A-Za-z]/.test(w)) {
      const e = /^[A-Z]{1,5}$/.test(w) ? "" : english ? english(w) : "";
      const b = e && borrowed(e);
      return b || w.replace(/[^A-Za-z]/g, "").split("").map(function (c) { return dict.get(LETTERS[c.toUpperCase()]) || sound(LETTERS[c.toUpperCase()]); }).join(" ");
    }
    return /[฀-๿]/.test(w) ? sound(w) : "";
  };
  /* a space or a sign is where a Thai speaker pauses */
  const parts = [];
  normalize(text).split(/[\s,;:.!?…()"“”'‘’\n]+/).forEach(function (bit) {
    if (!bit) return;
    const words = [];
    bit.split(/(ๆ)|·+/).filter(Boolean).forEach(function (piece) {
      if (piece === "ๆ") { if (words.length) words.push(words[words.length - 1]); else if (parts.length) parts[parts.length - 1].push(parts[parts.length - 1].slice(-1)[0]); return; }
      segment(piece, has, longest).forEach(function (w) { const s = read(w); if (s) words.push(s); });
    });
    if (words.length) parts.push(words);
  });
  return parts.map(function (w) { return w.join(" "); });
}

module.exports = { sounds: sounds, normalize: normalize, segment: segment, sound: sound, borrowed: borrowed };
