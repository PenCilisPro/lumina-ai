/* Lumina desktop — English text to the sounds its voice reads.
   Words come from misaki's American lists (data/en.tsv.gz, Apache-2.0), with
   its rules for -s, -ed and -ing. A word that isn't there is put together from
   two that are, or read by the spelling rules at the end.                  */
"use strict";

const VOWEL = /[AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ]/;
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "  twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const ORDINAL = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
const MONEY = { "$": ["dollar", "cent"], "£": ["pound", "pence"], "€": ["euro", "cent"], "฿": ["baht", "satang"] };
const SHORT = { "mr.": "mister", "mrs.": "missus", "ms.": "miz", "dr.": "doctor", "st.": "saint", "vs.": "versus", "vs": "versus", "etc.": "et cetera", "e.g.": "for example", "i.e.": "that is", "approx.": "approximately", "km": "kilometers", "kg": "kilograms", "cm": "centimeters", "mm": "millimeters", "mb": "megabytes", "gb": "gigabytes", "tb": "terabytes", "ghz": "gigahertz", "mhz": "megahertz", "kwh": "kilowatt hours" };
const SIGNS = { "%": " percent", "&": " and ", "+": " plus ", "=": " equals ", "@": " at ", "°": " degrees ", "/": " slash " };
/* newer than the lists */
const EXTRA = { lumina: "lˈumənə", lumi: "lˈumi", baht: "bˈɑt", satang: "sətˈæŋ", miz: "mˌɪz", wifi: "wˈIfˌI", emoji: "ɪmˈOʤi", app: "ˈæp", apps: "ˈæps", ok: "ˌOkˈA", okay: "ˌOkˈA" };

function whole(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  if (n < 1000) return ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + whole(n % 100) : "");
  for (const [size, name] of [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"], [1e3, "thousand"]]) {
    if (n >= size) return whole(Math.floor(n / size)) + " " + name + (n % size ? " " + whole(n % size) : "");
  }
  return "";
}
function each(s) { return s.split("").map(function (d) { return ONES[+d]; }).join(" "); }
function number(s) {
  const minus = s[0] === "-", p = s.replace(/[-,]/g, "").split(".");
  const long = p[0].length > 12 || /^0\d/.test(p[0]);
  return (minus ? "minus " : "") + (long ? each(p[0]) : whole(+p[0])) + (p[1] ? " point " + each(p[1]) : "");
}
function year(s) {
  const a = +s.slice(0, 2), b = +s.slice(2);
  if (a % 10 === 0 && b < 10) return whole(+s);
  return whole(a) + " " + (b === 0 ? "hundred" : b < 10 ? "oh " + ONES[b] : whole(b));
}
function ordinal(s) {
  const w = whole(+s).split(" "), last = w.pop();
  return w.concat(ORDINAL[last] || (/y$/.test(last) ? last.slice(0, -1) + "ieth" : last + "th")).join(" ");
}

function normalize(text) {
  return text
    .replace(/[‘’]/g, "'").replace(/[“”"]/g, "").replace(/\s*[—–]\s*/g, ", ").replace(/\.{3,}/g, "…")
    .replace(/([$£€฿])\s?(\d[\d,]*)(?:\.(\d\d))?(?!\d)(\s(?:thousand|million|billion|trillion))?/g, function (m, c, n, cents, big) {
      const u = MONEY[c], v = number(n);
      return v + (big || "") + " " + u[0] + (v === "one" && !big || c === "฿" ? "" : "s") + (+cents ? " " + whole(+cents) + " " + u[1] + (+cents === 1 || c === "£" || c === "฿" ? "" : "s") : "");
    })
    .replace(/\b(\d{1,2}):(\d{2})\b/g, function (m, h, mi) { return whole(+h) + (+mi === 0 ? (/^\s*[ap]\.?m/i.test(arguments[4].slice(arguments[3] + m.length)) ? "" : " o'clock") : " " + (+mi < 10 ? "oh " + ONES[+mi] : whole(+mi))); })
    .replace(/\b([ap])\.m\.(?=\s|$)/gi, "$1m").replace(/(\d|[a-z]\s)(am|pm)\b/gi, function (m, a, b) { return a + (/\s$/.test(a) ? "" : " ") + b.toUpperCase(); })
    .replace(/\b(\d+)(st|nd|rd|th)\b/gi, function (m, n) { return ordinal(n); })
    .replace(/\b(1[1-9]\d\d|20\d\d)s\b/g, function (m, y) { return year(y) + "s"; }).replace(/(?<![\d,.$-])(1[1-9]\d\d|20\d\d)(?![\d,%]|\.\d)/g, year)
    .replace(/(\d)\s*-\s*(?=\d)/g, "$1 to ")
    .replace(/(?<![\w])-?\d[\d,]*(?:\.\d+)?/g, function (m) { const tail = /,$/.test(m) ? "," : ""; return number(m.replace(/,$/, "")) + tail; })
    .replace(/\d+/g, function (m) { return " " + number(m) + " "; })
    .replace(/[%&+=@°/]/g, function (c) { return SIGNS[c]; });
}

/* ---------------- one word ---------------- */

const plural = function (s) { return s + (/[ptkfθ]$/.test(s) ? "s" : /[szʃʒʧʤ]$/.test(s) ? "ᵻz" : "z"); };
const past = function (s) {
  if (/[pkfθʃsʧ]$/.test(s)) return s + "t";
  if (/d$/.test(s)) return s + "ᵻd";
  if (/t$/.test(s)) return (/[AIOWYiuæɑəɛɪɹʊʌ]t$/.test(s) ? s.slice(0, -1) + "ɾ" : s) + "ᵻd";
  return s + "d";
};
const going = function (s) { return (/[AIOWYiuæɑəɛɪɹʊʌ]t$/.test(s) ? s.slice(0, -1) + "ɾ" : s) + "ɪŋ"; };

function known(dict, w) {
  const find = function (x) { return EXTRA[x] || dict.get(x) || dict.get(x[0].toUpperCase() + x.slice(1)) || ""; };
  let s = find(w);
  if (s) return s;
  const from = function (stems, end) { for (const x of stems) { const r = x.length > 1 && find(x); if (r) return end(r); } return ""; };
  if (/'s$/.test(w)) return from([w.slice(0, -2)], plural);
  if (/'$/.test(w)) return known(dict, w.slice(0, -1));
  if (/[^s]s$/.test(w)) s = from([w.slice(0, -1), /es$/.test(w) ? w.slice(0, -2) : "", /ies$/.test(w) ? w.slice(0, -3) + "y" : ""], plural);
  else if (/ed$/.test(w)) s = from([w.slice(0, -1), w.slice(0, -2), /ied$/.test(w) ? w.slice(0, -3) + "y" : "", /(.)\1ed$/.test(w) ? w.slice(0, -3) : ""], past);
  else if (/ing$/.test(w)) s = from([w.slice(0, -3), w.slice(0, -3) + "e", /(.)\1ing$/.test(w) ? w.slice(0, -4) : ""], going);
  else if (/ly$/.test(w)) s = from([w.slice(0, -2)], function (r) { return r + "li"; });
  return s;
}
function letters(dict, w) {
  const s = w.split("").map(function (c) { return (dict.get(c.toUpperCase()) || "").replace("ˈ", "ˌ"); }).join("");
  const i = s.lastIndexOf("ˌ");
  return i < 0 ? s : s.slice(0, i) + "ˈ" + s.slice(i + 1);
}
/* spelling to sound for names nobody has listed, longest piece first */
const RULES = [["tion", "ʃən"], ["sion", "ʒən"], ["ough", "O"], ["augh", "ɔ"], ["eigh", "A"], ["igh", "I"], ["tch", "ʧ"], ["sch", "sk"], ["ch", "ʧ"], ["sh", "ʃ"], ["th", "θ"], ["ph", "f"], ["wh", "w"], ["ck", "k"], ["ng", "ŋ"], ["qu", "kw"], ["kn", "n"], ["wr", "ɹ"],
  ["ee", "i"], ["ea", "i"], ["oo", "u"], ["ou", "W"], ["ow", "O"], ["oa", "O"], ["ai", "A"], ["ay", "A"], ["ei", "A"], ["ey", "i"], ["oi", "Y"], ["oy", "Y"], ["au", "ɔ"], ["aw", "ɔ"], ["ew", "u"], ["ie", "i"], ["ue", "u"],
  ["ar", "ɑɹ"], ["er", "əɹ"], ["ir", "ɜɹ"], ["or", "ɔɹ"], ["ur", "ɜɹ"], ["a", "æ"], ["e", "ɛ"], ["i", "ɪ"], ["o", "ɑ"], ["u", "ʌ"], ["y", "i"], ["b", "b"], ["c", "k"], ["d", "d"], ["f", "f"], ["g", "ɡ"], ["h", "h"], ["j", "ʤ"], ["k", "k"], ["l", "l"], ["m", "m"], ["n", "n"], ["p", "p"], ["r", "ɹ"], ["s", "s"], ["t", "t"], ["v", "v"], ["w", "w"], ["x", "ks"], ["z", "z"]];
const LONG = { a: "A", e: "i", i: "I", o: "O", u: "u" };
function guess(w) {
  let out = "";
  for (let i = 0; i < w.length;) {
    if (w[i] === w[i + 1] && !/[aeiou]/.test(w[i])) { i++; continue; }
    if (w[i] === "e" && i === w.length - 1 && out.match(VOWEL)) break;
    if (/[aeiou]/.test(w[i]) && /^.[bcdfgklmnpstvz]e$/.test(w.slice(i))) { out += LONG[w[i]]; i++; continue; }
    if (/[aeiou]/.test(w[i]) && i === w.length - 1) { out += w[i] === "a" ? "ə" : LONG[w[i]]; break; }
    if (/^c[eiy]/.test(w.slice(i))) { out += "s"; i++; continue; }
    if (/^g[eiy]/.test(w.slice(i))) { out += "ʤ"; i++; continue; }
    if (w[i] === "y" && /^y[aeiou]/.test(w.slice(i))) { out += "j"; i++; continue; }
    const r = RULES.find(function (x) { return w.startsWith(x[0], i); });
    if (r) { out += r[1]; i += r[0].length; } else i++;
  }
  const v = out.search(VOWEL);
  return v < 0 ? "" : out.slice(0, v) + "ˈ" + out.slice(v);
}
function word(dict, raw) {
  const w = raw.toLowerCase();
  if (raw === "I") return "ˌI";
  if (raw === "AM") return "ˌAˈɛm";
  if (/^[A-Z]{2,5}$/.test(raw) && !dict.get(raw)) { const k = raw.length > 3 && known(dict, w); return k || letters(dict, raw); }
  if (dict.get(raw) && raw !== w) return dict.get(raw);
  const s = known(dict, w);
  if (s) return s;
  if (!/[aeiouy]/.test(w)) return letters(dict, w.replace(/[^a-z]/g, ""));
  /* Supa+base, Clip+forge */
  for (let i = w.length - 3; i >= 3; i--) {
    const a = known(dict, w.slice(0, i)), b = a && known(dict, w.slice(i));
    if (a && b) return a + b.replace("ˈ", "ˌ");
  }
  return guess(w.replace(/[^a-z]/g, ""));
}

/* -> one string of sounds, signs included: they make the voice pause */
function sounds(text, dict) {
  const toks = normalize(text).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/…/g, "… ")
    .replace(/\S+/g, function (t) { return SHORT[t.toLowerCase()] || t; })
    .replace(/[A-Za-z]*[a-z][A-Z][A-Za-z]*/g, function (t) { return known(dict, t.toLowerCase()) ? t.toLowerCase() : t.replace(/([a-z])([A-Z])/g, "$1 $2"); })
    .match(/[A-Za-z]+(?:'[A-Za-z]+)*|[;:,.!?…]|[-()]/g) || [];
  const read = toks.map(function (t) { return /[A-Za-z]/.test(t) ? word(dict, t) : /[-()]/.test(t) ? "" : t; });
  let out = "";
  toks.forEach(function (t, i) {
    let s = read[i];
    if (!s) return;
    if (/[A-Za-z]/.test(t)) {
      const l = t.toLowerCase(), next = read[i + 1] || "", vowel = VOWEL.test((next.replace(/[ˈˌ]/g, ""))[0] || "");
      if (t === "a") s = "ɐ"; else if (l === "an") s = "ɐn"; else if (l === "the") s = vowel ? "ði" : "ðə"; else if (l === "to") s = !next || /[;:,.!?…]/.test(next) ? "tˈu" : vowel ? "tʊ" : "tə";
      out += (out ? " " : "") + s;
    } else if (!/[;:,.!?…]$/.test(out)) out += s;
  });
  return out.trim();
}

module.exports = { sounds: sounds, normalize: normalize, word: word };
