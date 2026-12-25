/* Lumina AI — real files from what a model writes: how they look.

   A document can start with one line that says so:
     Style: look=magazine, title=slab, font=official, color=coral+teal
   This file reads that line, understands the same wishes in a person's own
   words ("make it green", "ใช้ฟอนต์อ่านง่าย"), picks a look that suits what
   the document is when nobody asked, and turns it all into colors, fonts and
   CSS. Every color is made dark or light enough to read before it's used.

     LM.docs.style.settle(source, { name, kind, said, before, others })
       -> the source with its Style line, so a file keeps its look
     LM.docs.style.theme(spec) -> the colors; .css(spec, theme) -> the page

   The fonts are in assets/fonts/doc (open licenses, LICENSES.txt), each with
   Latin and Thai. js/docs-files.js puts the ones a file uses inside it.   */
(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const D = node ? require("./docs.js") : root.LM.docs;
  const BASE = Object.assign({}, D.LOOK), SERIES = D.SERIES.slice();
  const THAI = /[\u0e00-\u0e7f]/, WIDER = /[\u0100-\u02ff\u1e00-\u1eff]/;

  /* ================= fonts =================
     k: size next to the others · say: other names people and models use   */
  const FONTS = {
    official: { family: "Sarabun", k: 1.06, say: "sarabun|th sarabun(?: new| psk)?|formal|government|standard|document|สารบรรณ|สารบัญ|ทางการ|ราชการ|เรียบร้อย" },
    easy: { family: "IBM Plex Sans Thai Looped", k: 0.98, say: "ibm plex(?: sans)?(?: thai)?(?: looped)?|looped|easy to read|easier to read|more readable|readable|legible|clear|อ่านง่าย|มีหัว|ชัดเจน|ชัด ๆ|ชัดๆ" },
    modern: { family: "Anuphan", k: 1.02, say: "anuphan|figtree|sans[- ]?serif|sans|arial|helvetica|calibri|inter|roboto|open sans|clean|simple|plain|loopless|ทันสมัย|สมัยใหม่|โมเดิร์น|ไม่มีหัว|เรียบง่าย|เรียบ ๆ|เรียบๆ|เรียบ" },
    geometric: { family: "Prompt", k: 0.94, say: "prompt|futura|poppins|montserrat|geometric|wide" },
    bold: { family: "Kanit", k: 1, say: "kanit|impact|thick|heavy|strong|sporty|หนา ๆ|หนาๆ|ตัวหนา|หนา|แข็งแรง" },
    rounded: { family: "Mitr", k: 0.95, say: "mitr|nunito|quicksand|round(?:ed)?|soft|bubbly|bubble|chunky|มน ๆ|มนๆ|กลม ๆ|กลมๆ|กลม|นุ่ม" },
    tech: { family: "Chakra Petch", k: 1, say: "chakra(?: petch)?|futuristic|techno|tech|square|digital|gaming|monospace|courier(?: new)?|ล้ำ ๆ|ล้ำๆ|ล้ำ|เทค|เหลี่ยม" },
    serif: { family: "Trirong", k: 0.98, say: "trirong|times(?: new roman)?|georgia|garamond|cambria|playfair|baskerville|classic|traditional|old[- ]?style|academic|คลาสสิก|คลาสสิค|เซอริฟ|แบบหนังสือ|วิชาการ" },
    slab: { family: "Pridi", k: 0.97, say: "pridi|rockwell|slab(?: serif)?|storybook|warm|อบอุ่น|นิทาน" },
    luxury: { family: "Fahkwang", k: 0.93, say: "fahkwang|fah kwang|didot|bodoni|luxur(?:y|ious)|fashion|vogue|elegant|fancy|หรูหรา|หรู ๆ|หรูๆ|หรู|แฟชั่น|ฟ้ากว้าง" },
    handwritten: { family: "Mali", k: 0.96, say: "mali|comic sans(?: ms)?|hand[- ]?writ(?:ten|ing)|hand[- ]?drawn|childlike|kids?|cute|playful|fun|friendly|ลายมือ|มะลิ|น่ารัก|เด็ก ๆ|เด็กๆ|เขียนมือ" },
    calligraphy: { family: "Charm", k: 1.16, say: "charm|calligraph(?:y|ic)|script|cursive|brush|wedding|อักษรวิจิตร|คัดลายมือ|ตัวเขียน|พู่กัน|วิจิตร|การ์ดเชิญ" }
  };
  /* which weight is the bold one: some are too black at 700 */
  const BOLD = { geometric: 600, bold: 600, rounded: 600, slab: 600 };
  const fontWord = {};
  Object.keys(FONTS).forEach(function (k) { fontWord[k] = new RegExp("^(?:" + k + "|" + FONTS[k].say + ")$", "i"); });
  function fontOf(s) { s = clean(s).replace(/\s*(?:font|typeface|ฟอนต์)\s*/gi, " ").trim(); return Object.keys(FONTS).find(function (k) { return fontWord[k].test(s); }) || ""; }

  /* ================= colors ================= */

  const COLORS = {
    red: "D92D2A", tomato: "E5484D", crimson: "B3132B", burgundy: "7B1E3A", maroon: "7A1F2B", coral: "F0624D", salmon: "F28B74", terracotta: "BF5B36", orange: "EA6A12", peach: "F6A77B",
    amber: "E79A0B", gold: "C8961E", yellow: "F4C20D", mustard: "C99A14", cream: "D9C49A", beige: "CDB58A", lime: "7DB813", green: "1C9A4B", emerald: "0E9F6E", forest: "1F5A3C", olive: "6E7B22", sage: "7C9A7E", mint: "36BF97",
    teal: "0F8A8A", turquoise: "12A5A8", cyan: "0899B8", sky: "2F9BE0", blue: "2468D6", cobalt: "1D4FBF", navy: "1C3463", indigo: "4650CF", violet: "6A3FD6", purple: "7A35C9", lavender: "9A83DA", plum: "7D2E68",
    magenta: "C81E9A", pink: "E5488B", rose: "D6416B", brown: "80552F", chocolate: "5E3A21", gray: "5F6B7A", charcoal: "323C48", black: "17191C"
  };
  /* the same in other words, longest first when they're looked for */
  const ALSO = {
    "navy blue": "navy", "dark blue": "navy", "sky blue": "sky", "light blue": "sky", "baby blue": "sky", "royal blue": "cobalt", "dark green": "forest", "forest green": "forest", "olive green": "olive", "lime green": "lime", "mint green": "mint",
    "wine red": "burgundy", wine: "burgundy", "dark red": "maroon", scarlet: "red", "hot pink": "magenta", fuchsia: "magenta", lilac: "lavender", grey: "gray", silver: "gray", tan: "beige", aqua: "turquoise", golden: "gold", "rose gold": "salmon",
    "เลือดหมู": "burgundy", "เลือดนก": "crimson", "แดงเข้ม": "maroon", "แดง": "red", "ส้มอิฐ": "terracotta", "อิฐ": "terracotta", "ส้มอ่อน": "peach", "ส้ม": "orange", "พีช": "peach", "เหลือง": "yellow", "มัสตาร์ด": "mustard", "ทอง": "gold", "ครีม": "cream", "เบจ": "beige",
    "เขียวเข้ม": "forest", "เขียวขี้ม้า": "olive", "เขียวมะกอก": "olive", "เขียวมะนาว": "lime", "เขียวมิ้นท์": "mint", "เขียวมิ้นต์": "mint", "มิ้นท์": "mint", "มิ้นต์": "mint", "เขียวอ่อน": "mint", "เขียวหัวเป็ด": "teal", "เขียวน้ำทะเล": "teal", "เทอร์ควอยซ์": "turquoise", "เขียว": "green",
    "ฟ้าเข้ม": "blue", "ฟ้า": "sky", "น้ำเงินเข้ม": "navy", "กรมท่า": "navy", "กรม": "navy", "น้ำเงิน": "blue", "คราม": "indigo", "ม่วงอ่อน": "lavender", "ลาเวนเดอร์": "lavender", "ม่วง": "purple", "บานเย็น": "magenta", "ชมพูเข้ม": "rose", "ชมพูอ่อน": "light pink", "ชมพู": "pink",
    "น้ำตาลเข้ม": "chocolate", "น้ำตาล": "brown", "เทา": "gray", "ดำ": "black"
  };
  const MANY = /^(?:rainbow|colou?rful|multi[- ]?colou?r(?:ed)?|many colou?rs|lots of colou?rs|รุ้ง|สีรุ้ง|หลากสี|หลายสี|สีสัน|สีสันสดใส|สดใส)$/i;
  const RAINBOW = ["E5488B", "EA6A12", "1C9A4B", "2468D6", "7A35C9"];
  const NAMES = Object.keys(COLORS).concat(Object.keys(ALSO)).sort(function (a, b) { return b.length - a.length; });

  const chan = function (h, i) { return parseInt(h.substr(i * 2, 2), 16); };
  const hex = function (r, g, b) { return [r, g, b].map(function (v) { return ("0" + Math.max(0, Math.min(255, Math.round(v))).toString(16)).slice(-2); }).join("").toUpperCase(); };
  function light(h) { const c = [0, 1, 2].map(function (i) { const v = chan(h, i) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722; }
  /* how well one shows on the other: 4.5 is what small text needs */
  function contrast(a, b) { const p = light(a), q = light(b); return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); }
  function mix(a, b, t) { return hex.apply(null, [0, 1, 2].map(function (i) { return chan(a, i) + (chan(b, i) - chan(a, i)) * t; })); }
  function hsl(h) {
    const r = chan(h, 0) / 255, g = chan(h, 1) / 255, b = chan(h, 2) / 255, hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo, l = (hi + lo) / 2;
    if (!d) return [0, 0, l];
    const u = hi === r ? (g - b) / d + (g < b ? 6 : 0) : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [u * 60, d / (1 - Math.abs(2 * l - 1)), l];
  }
  function unhsl(u, s, l) { const f = function (n) { const k = (n + u / 30) % 12, a = s * Math.min(l, 1 - l); return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; }; return hex(f(0), f(8), f(4)); }
  /* darker until it reads on `on`; yellows turn to amber and not to mud */
  function dark(h, on, want) {
    const c = hsl(h);
    let u = c[0], l = c[2], out = h;
    while (contrast(out, on) < want && l > 0.03) { l -= 0.015; if (u > 40 && u < 62) u -= 0.5; out = unhsl(u, c[1], l); }
    return out;
  }

  /* one name, or #hex, with "light", "dark" or "pastel" before or after it */
  function colorOf(s) {
    s = clean(s).replace(/^สี\s*/, "").replace(/\s+(?:tones?|shades?|colou?rs?)$/, "");
    const h = /^#?([0-9a-f]{6})$/i.exec(s) || /^#([0-9a-f]{3})$/i.exec(s);
    if (h) return h[1].length === 3 ? h[1].replace(/./g, "$&$&").toUpperCase() : h[1].toUpperCase();
    if (COLORS[s]) return COLORS[s];
    if (ALSO[s] && COLORS[ALSO[s]]) return COLORS[ALSO[s]];
    const m = /^(light|pale|soft|pastel|dark|deep|bright|vivid)\s+(.+)$/.exec(s) || /^(.+?)\s*(อ่อน|พาสเทล|เข้ม|สด)$/.exec(s);
    if (!m) return "";
    const thai = THAI.test(s), base = colorOf(thai ? m[1] : m[2]), how = thai ? m[2] : m[1];
    if (!base) return "";
    if (/^(?:dark|deep|เข้ม)$/.test(how)) return mix(base, "000000", 0.4);
    if (/^(?:bright|vivid|สด)$/.test(how)) return base;
    return mix(base, "FFFFFF", 0.42);
  }
  /* "สีฟ้า" -> "sky": the line a file keeps is in plain English names */
  function named(s) {
    s = clean(s).replace(/^สี\s*/, "");
    if (!THAI.test(s)) return s;
    if (ALSO[s]) return ALSO[s];
    const m = /^(.+?)\s*(อ่อน|พาสเทล|เข้ม|สด)$/.exec(s);
    return m ? (m[2] === "เข้ม" ? "dark " : m[2] === "สด" ? "" : "light ") + named(m[1]) : s;
  }
  function colorsOf(s) {
    if (MANY.test(clean(s))) return RAINBOW.slice();
    return clean(s).split(/\s*[+/&,]\s*|\s+and\s+|\s+with\s+|\s*(?:และ|กับ)\s*/).map(colorOf).filter(Boolean).filter(function (c, i, l) { return l.indexOf(c) === i; }).slice(0, 5);
  }

  /* one color's jobs: a text · d darker text · f filled areas · n words on a
     filled area · t a tint behind words · m a marker's stroke · g the color
     itself, for bars and lines · b big headings, which read at less         */
  function tones(c) {
    const t = mix(c, "FFFFFF", light(c) > 0.35 ? 0.8 : 0.89), m = mix(c, "FFFFFF", light(c) > 0.35 ? 0.62 : 0.76);
    const pale = light(c) > 0.26, f = pale ? c : dark(c, "FFFFFF", 4.6);
    return { a: dark(dark(c, "FFFFFF", 5), t, 4.8), d: dark(dark(c, "FFFFFF", 9), m, 7), f: f, n: pale ? "1C1F24" : "FFFFFF", t: t, m: m, g: light(c) > 0.7 ? dark(c, "FFFFFF", 1.5) : c, b: dark(c, "FFFFFF", 3.4) };
  }
  function theme(spec) {
    const list = spec && spec.color ? colorsOf(spec.color) : [];
    if (!list.length) return Object.assign({ SERIES: SERIES, tones: [tones(BASE.BLUE)] }, BASE, { ONDEEP: "C9D8EA" });
    const all = list.map(tones), one = all[0], rest = SERIES.filter(function (s) { return list.every(function (c) { const p = hsl(c), q = hsl(s), d = Math.abs(p[0] - q[0]); return p[1] < 0.12 || Math.min(d, 360 - d) > 24; }); });
    /* a chart's colors: the document's own first, none so pale it's lost on white */
    const own = list.map(function (c) { return light(c) > 0.55 ? dark(c, "FFFFFF", 1.9) : c; });
    return Object.assign({}, BASE, { BLUE: one.a, DEEP: one.d, TINT: one.t, ONDEEP: mix(one.f, "FFFFFF", 0.78), SERIES: own.concat(rest, SERIES).slice(0, 8), tones: all });
  }

  /* ================= looks ================= */

  const LOOKS = {
    clean: "clean|simple|plain|basic|เรียบง่าย|เรียบ ๆ|เรียบๆ|เรียบ|สะอาด",
    bold: "bold|strong|poster|striking|modern|eye[- ]?catching|โดดเด่น|เด่น ๆ|เด่นๆ|เด่น|ทันสมัย|โมเดิร์น",
    report: "report|formal|professional|business|corporate|official|academic|serious|ทางการ|มืออาชีพ|ธุรกิจ|วิชาการ|รายงาน",
    magazine: "magazine|editorial|newspaper|article|นิตยสาร|แมกกาซีน|หนังสือพิมพ์",
    playful: "playful|fun|cute|cheerful|kids?|childish|friendly|colou?rful|น่ารัก|สดใส|สนุก ๆ|สนุกๆ|สนุก|เด็ก ๆ|เด็กๆ",
    elegant: "elegant|luxur(?:y|ious)|fancy|classy|wedding|invitation|romantic|หรูหรา|หรู ๆ|หรูๆ|หรู|สง่า|การ์ดเชิญ|โรแมนติก",
    minimal: "minimal(?:ist|istic)?|sleek|มินิมอล|มินิมัล|น้อย ๆ|น้อยๆ",
    notes: "notes?|study|study notes|highlighter|highlighted|notebook|โน้ต|โน๊ต|จดโน้ต|สรุป|ไฮไลท์|ไฮไลต์"
  };
  const lookWord = {};
  Object.keys(LOOKS).forEach(function (k) { lookWord[k] = new RegExp("^(?:" + LOOKS[k] + ")$", "i"); });
  function lookOf(s) { s = clean(s); return Object.keys(LOOKS).find(function (k) { return lookWord[k].test(s); }) || ""; }
  const SIZES = { small: 0.9, large: 1.16 };
  function sizeOf(s) { s = clean(s); return /^(?:large|larger|big|bigger|huge|ใหญ่|ใหญ่ขึ้น|ใหญ่ ๆ)$/.test(s) ? "large" : /^(?:small|smaller|tiny|เล็ก|เล็กลง)$/.test(s) ? "small" : ""; }

  /* What suits what: look, title's font, words' font, colors. A file takes
     one of its kind's rows, by its title, so two reports needn't be twins. */
  const SUITS = {
    formal: ["report serif official navy", "minimal official official charcoal", "clean easy easy forest", "report serif serif burgundy", "report official easy cobalt"],
    business: ["bold geometric modern indigo+amber", "report official official teal+navy", "bold bold official forest+gold", "report serif easy navy+gold", "clean modern modern cobalt+orange", "minimal geometric modern red"],
    study: ["notes handwritten easy purple+pink+teal+amber", "notes rounded modern sky+orange+green+rose", "playful geometric easy teal+coral+violet+amber", "notes slab official emerald+amber+blue+rose"],
    travel: ["magazine slab official coral+teal", "bold rounded modern teal+amber", "magazine luxury modern forest+terracotta", "bold geometric modern sky+orange", "magazine serif easy cobalt+coral"],
    food: ["magazine serif official terracotta+olive", "elegant luxury official burgundy+gold", "playful rounded modern orange+green", "magazine slab easy tomato+mustard"],
    kids: ["playful handwritten handwritten rainbow", "playful rounded handwritten pink+sky+amber+green", "notes handwritten modern coral+turquoise+violet+amber"],
    invite: ["elegant calligraphy serif gold+burgundy", "elegant luxury modern rose+gold", "elegant calligraphy easy forest+gold", "elegant serif serif plum+rose"],
    tech: ["minimal tech modern cyan", "bold tech modern indigo+cyan", "clean tech easy violet+cyan", "bold tech easy charcoal+lime"],
    sport: ["bold bold modern red+navy", "magazine bold modern orange+charcoal", "bold bold official green+amber"],
    other: ["clean modern modern blue+amber", "magazine slab easy teal+orange", "report serif official forest+gold", "bold geometric modern purple+pink", "minimal modern modern terracotta", "clean easy easy emerald+blue", "magazine luxury modern plum+amber"]
  };
  const KINDS = {
    invite: /invit(?:e|ation)|wedding|anniversary|ceremony|gala|menu card|save the date|การ์ดเชิญ|บัตรเชิญ|งานแต่ง|แต่งงาน|พิธี|เรียนเชิญ/gi,
    kids: /birthday|\bkids?\b|children|bedtime|cartoon|party|toy|วันเกิด|เด็ก|นิทาน|ปาร์ตี้|การ์ตูน/gi,
    food: /recipe|\bmenu\b|cook(?:ing|book)?|baking|\bcake|restaurant|\bmeal|ingredient|สูตร|เมนู|อาหาร|ขนม|ร้าน|วัตถุดิบ/gi,
    sport: /football|soccer|\bgym\b|workout|marathon|\bteam sheet|league|\bfitness|basketball|ฟุตบอล|กีฬา|ออกกำลัง|นักเตะ|วิ่ง|ฟิตเนส/gi,
    tech: /\bapi\b|software|\bcode\b|coding|robot|\bapp\b|server|\bai\b|database|developer|cyber|gaming|โปรแกรม|แอป|เทคโนโลยี|หุ่นยนต์|โค้ด/gi,
    study: /\bstudy|lesson|exam|chapter|biology|chemistry|physics|\bmath|grammar|vocabular|revision|cheat ?sheet|homework|\bquiz|summary|notes\b|สรุป|บทเรียน|สอบ|บทที่|วิชา|ชีววิทยา|เคมี|ฟิสิกส์|คณิต|ไวยากรณ์|คำศัพท์|การบ้าน|เนื้อหา/gi,
    travel: /\btrip|travel|itinerary|\btour|holiday|vacation|flight|hotel|beach|เที่ยว|ทริป|เดินทาง|โรงแรม|ทะเล/gi,
    formal: /contract|agreement|\bletter\b|dear (?:sir|mr|ms)|policy|\bminutes\b|certificate|resignation|\bresume|curriculum vitae|\bcv\b|hereby|terms|สัญญา|จดหมาย|หนังสือรับรอง|บันทึกข้อความ|รายงานการประชุม|ใบลา|เรียน (?:ท่าน|คุณ|ผู้)|ประวัติส่วนตัว|นโยบาย/gi,
    business: /report|proposal|budget|sales|revenue|strategy|marketing|invoice|quotation|forecast|quarter|business|\bplan\b|project|รายงาน|งบ|ยอดขาย|ธุรกิจ|การตลาด|แผน|โครงการ|ใบเสนอราคา|รายได้/gi
  };
  function hash(s) { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  function row(s) { const p = s.split(" "); return { look: p[0], title: p[1], font: p[2], color: p[3] }; }
  function kindOf(source, name) {
    const head = ((/^\s*#{1,3}\s+(.+)$/m.exec(source) || ["", ""])[1] + " " + String(name || "").replace(/[-_.]/g, " ") + " ").repeat(3), text = head + source.slice(0, 2500);
    let best = "other", most = 1;
    Object.keys(KINDS).forEach(function (k) { const n = (text.match(KINDS[k]) || []).length; if (n > most) { best = k; most = n; } });
    return best;
  }
  /* a look for a document nobody said anything about; `o.look` holds it to
     one look, `o.others` are Style specs this chat has seen lately */
  function pick(source, name, o) {
    o = o || {};
    let rows = SUITS[kindOf(source, name)].map(row);
    if (o.look) {
      const same = rows.filter(function (r) { return r.look === o.look; });
      rows = same.length ? same : [].concat.apply([], Object.keys(SUITS).map(function (k) { return SUITS[k].map(row); })).filter(function (r) { return r.look === o.look; });
    }
    const start = hash((/^\s*#\s+(.+)$/m.exec(source) || ["", name || ""])[1].trim()) % rows.length, seen = (o.others || []).filter(Boolean);
    for (let i = 0; i < rows.length; i++) { const r = rows[(start + i) % rows.length]; if (!seen.some(function (s) { return s.look === r.look && s.color === r.color; })) return r; }
    return rows[start];
  }

  /* ================= the Style line ================= */

  function clean(s) { return String(s || "").toLowerCase().replace(/[*_`"'“”‘’]/g, "").replace(/\s+/g, " ").trim(); }
  const KEYS = { look: "look", design: "look", template: "look", theme: "look", style: "look", font: "font", fonts: "font", body: "font", typeface: "font", title: "title", heading: "title", headings: "title", "title font": "title", "heading font": "title", color: "color", colour: "color", colors: "color", colours: "color", palette: "color", accent: "color", size: "size", "text size": "size", "font size": "size" };
  function fill(pairs) {
    const s = {};
    pairs.forEach(function (p) {
      const v = p[1];
      if (p[0] === "look" && lookOf(v)) s.look = lookOf(v);
      else if ((p[0] === "font" || p[0] === "title") && fontOf(v)) s[p[0]] = fontOf(v);
      else if (p[0] === "size" && sizeOf(v)) s.size = sizeOf(v);
      else if (p[0] === "color" && colorsOf(v).length) s.color = MANY.test(clean(v)) ? "rainbow" : clean(v).split(/\s*[+/&,]\s*|\s+and\s+|\s*(?:และ|กับ)\s*/).filter(colorOf).slice(0, 5).map(named).join("+");
    });
    return s;
  }
  /* -> { spec, rest }: spec is null when the document doesn't start with one */
  function split(source) {
    source = String(source || "");
    let pairs = [], rest = source, m = /^\s*\**\s*style\s*\**\s*[:：]\s*\**\s*([^\n]*)(?:\n|$)/i.exec(source);
    if (m) {
      m[1].split(/\s*[,;|·]\s*/).forEach(function (part) {
        const q = /^\s*([a-z ]+?)\s*[=:]\s*(.+?)\s*$/i.exec(part), key = q && KEYS[clean(q[1])];
        if (key) pairs.push([key, q[2]]);
        else if (pairs.length) pairs[pairs.length - 1][1] += ", " + part;
      });
    } else if ((m = /^\s*---\s*\n((?:[a-z ]+:[^\n]*\n){1,8})---\s*(?:\n|$)/i.exec(source))) {
      const lines = m[1].trim().split("\n").map(function (l) { const i = l.indexOf(":"); return [KEYS[clean(l.slice(0, i))], l.slice(i + 1)]; });
      pairs = lines.filter(function (p) { return p[0]; });
      /* "title:" up there is usually the document's own title */
      if (pairs.some(function (p) { return p[0] === "title" && !fontOf(p[1]); })) { const t = pairs.find(function (p) { return p[0] === "title"; }); pairs = pairs.filter(function (p) { return p !== t; }); if (!/^\s*#\s/m.test(source.slice(m[0].length))) source = m[0] + "# " + t[1].trim().replace(/^["']|["']$/g, "") + "\n\n" + source.slice(m[0].length); }
    }
    if (!pairs.length) return { spec: null, rest: rest };
    rest = source.slice(m[0].length).replace(/^\s*\n/, "");
    return { spec: fill(pairs), rest: rest };
  }
  function line(s) { return "Style: " + ["look", "title", "font", "color", "size"].filter(function (k) { return s[k] && !(k === "title" && s.title === s.font); }).map(function (k) { return k + "=" + s[k]; }).join(", "); }

  /* ================= a person's own words ================= */

  const esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); };
  const EN = NAMES.filter(function (n) { return !THAI.test(n); }).map(esc).join("|"), TH = NAMES.filter(function (n) { return THAI.test(n); }).map(esc).join("|");
  const HUE = "(?:(?:light|pale|soft|pastel|dark|deep|bright)\\s+)?(?:" + EN + "|#[0-9a-f]{6}|#[0-9a-f]{3})", HUES = HUE + "(?:(?:\\s*(?:,|and|&|\\+|with)\\s*)+" + HUE + ")*";
  const SI = "สี\\s*(?:" + TH + ")(?:อ่อน|พาสเทล|เข้ม|สด)?", SIS = SI + "(?:\\s*(?:และ|กับ|,|\\+|สลับ|ตัด|คู่กับ)*\\s*(?:สี\\s*)?(?:" + TH + ")(?:อ่อน|พาสเทล|เข้ม|สด)?)*";
  /* the color of one row or word isn't the document's */
  const PART = /\b(?:row|column|cell|word|sentence|line|paragraph|bar|slice)s?\b|แถว|คอลัมน์|ช่อง|คำว่า|บรรทัด|ย่อหน้า/i;
  const END = "(?=\\s*(?:$|[.,!?;)]|please|pls|plz|instead|theme|colou?rs?|tones?|palette|scheme|version|look|style|design|background|headings?|titles?|accents?|and|with|for|but|one|too|now|text|font|pdf|file|document|thanks|then|not))";
  const COLOR_EN = [
    new RegExp("\\b(?:make|turn|change|switch|set|colou?r|paint|do|have|want|like|prefer|try|use|using|go with|add)\\b[^.!?\\n]{0,50}?(?:\\b|(?=#))(" + HUES + ")" + END, "i"),
    new RegExp("\\b(?:in|to|into)\\s+(?:a\\s+)?(" + HUES + ")" + END, "i"),
    new RegExp("(?:\\b|(?=#))(" + HUES + ")\\s+(?:theme|colou?rs?|tones?|palette|scheme|headings?|titles?|accents?|version|design|look|style)\\b", "i"),
    new RegExp("\\b(?:colou?rs?|theme|palette)\\s*(?:should be|is|are|:|=)?\\s*(" + HUES + ")\\b", "i"),
    new RegExp("^\\s*(" + HUES + ")\\s*(?:please|pls)?\\s*[.!?]*\\s*$", "i")
  ];
  /* "ทะเลสีฟ้า" is a blue sea; "ขอสีฟ้า", "pdf สีฟ้า" and "หัวข้อสีฟ้า" are wishes */
  const THAI_COLOR = new RegExp("(?:^|[^\\u0e00-\\u0e7f]|เป็น|ใช้|ขอ|เอา|โทน|ธีม|ทำ|เปลี่ยน|อยากได้|ให้|ไฟล์|หัวข้อ|หัวเรื่อง|ตัวหนังสือ|ตัวอักษร|ฟอนต์|พื้น|พื้นหลัง|เน้น|ชอบ|แบบ|กับ|ลอง|ด้วย|ใส่)(" + SIS + ")");
  const DROP = [
    new RegExp("\\b(?:not|no|don['’]?t (?:use|want|like)|without|instead of|rather than|anything but|less|too|hate|from)\\s+(?:so |the |a |any )?" + HUE + "\\b", "gi"),
    new RegExp("\\b" + HUE + "\\s+(?=(?:in)?to\\s)", "gi"),
    new RegExp("(?:ไม่เอา|ไม่ใช้|อย่าใช้|ไม่ชอบ|แทนที่|แทน|จาก|เลิกใช้|ไม่ใช่)\\s*" + SI, "g"), new RegExp(SI + "\\s*(?=(?:ให้)?\\s*เป็น\\s*สี)", "g")
  ];
  const COLORFUL = /\b(?:rainbow|more colou?rs|more colou?rful|colou?rful|multi[- ]?colou?r(?:ed)?|lots of colou?rs|many colou?rs|different colou?rs for)\b|หลากสี|หลายสี|สีรุ้ง|สีสัน|สีเยอะ/i;
  const OTHER_COLOR = /\b(?:another|(?:a |some )?different|other|new|change (?:the|its)|nicer|better)\s+colou?rs?\b|(?:เปลี่ยน|ขอ|ลอง)\s*สี(?!\s*\S*เป็น)(?:\s*(?:อื่น|ใหม่|หน่อย|ให้|ที)|\s*$)|สีอื่น/i;
  const ABOUT_FONT = /\b(?:fonts?|typefaces?|lettering|letters|handwriting|handwritten)\b|ฟอนต์|ฟ้อนต์|ฟอนท์|ฟ้อน|ตัวอักษร|ตัวหนังสือ|ลายมือ/i;
  const OTHER_FONT = /\b(?:another|(?:a )?different|other|new|change (?:the|its)|nicer|better)\s+(?:fonts?|typefaces?)\b|เปลี่ยน\s*(?:ฟอนต์|ฟ้อนต์|ฟอนท์|ตัวอักษร|ตัวหนังสือ)|(?:ฟอนต์|ฟ้อนต์|ฟอนท์)\s*(?:อื่น|ใหม่)/i;
  const BIGGER = /\b(?:bigger|larger|large|big)\s+(?:text|fonts?|letters|print|type)\b|\b(?:text|fonts?|letters|words)\b[^.!?\n]{0,16}\b(?:bigger|larger)\b|(?:ตัวหนังสือ|ตัวอักษร|ฟอนต์|ตัว)\s*(?:ให้)?\s*(?:ใหญ่|โต)/i, SMALLER = /\b(?:smaller|small|tiny)\s+(?:text|fonts?|letters|print|type)\b|\b(?:text|fonts?|letters|words)\b[^.!?\n]{0,16}\bsmaller\b|(?:ตัวหนังสือ|ตัวอักษร|ฟอนต์|ตัว)\s*(?:ให้)?\s*เล็ก/i;
  const OTHER_LOOK = /\b(?:another|(?:a )?different|other|new)\s+(?:look|style|design|layout|theme)\b|\b(?:look|style|design) different\b|\bredesign\b|(?:เปลี่ยน|ขอ)\s*(?:แบบ|สไตล์|ดีไซน์|ธีม)(?:\s*(?:อื่น|ใหม่|หน่อย|ให้)|\s*$)/i;
  /* longest name first: "times new roman" before "roman", "sans serif" before "serif" */
  const FONT_FIND = [].concat.apply([], Object.keys(FONTS).map(function (k) { return [[k, k]].concat(FONTS[k].say.split(/\|(?![^(]*\))/).map(function (w) { return [w, k]; })); })).sort(function (a, b) { return b[0].length - a[0].length; });
  const LOOK_FIND = [].concat.apply([], Object.keys(LOOKS).map(function (k) { return LOOKS[k].split(/\|(?![^(]*\))/).map(function (w) { return [w, k]; }); })).sort(function (a, b) { return b[0].length - a[0].length; });
  const edge = function (w) { return new RegExp(/[\u0e00-\u0e7f]/.test(w) ? w : "\\b(?:" + w + ")\\b", "i"); };

  /* What a message asks of a document's look. "other" means a different one
     than now. Only words that are about the look count: "a PDF about green
     tea" asks for tea. */
  function asked(said) {
    const text = String(said || "").replace(/\s+/g, " ").slice(0, 1500), out = {};
    if (!text.trim()) return out;
    let t = text;
    DROP.forEach(function (re) { t = t.replace(re, " "); });
    t.split(/[.!?;\n]+|\bbut\b|แต่/).forEach(function (bit) {
      if (out.color || PART.test(bit)) return;
      let got = null;
      COLOR_EN.some(function (re) { got = re.exec(bit); return got; });
      if (!got) got = THAI_COLOR.exec(bit);
      if (!got) return;
      const list = got[1].toLowerCase().split(/\s*(?:,|\band\b|&|\+|\bwith\b|และ|กับ|สลับ|ตัด|คู่กับ)\s*|(?!^)(?=สี)/).map(function (s) { return s.trim().replace(/^สี\s*/, ""); }).filter(colorOf);
      if (list.length) out.color = list.slice(0, 5).map(named).join("+");
    });
    if (!out.color && /\bblack[- ]?(?:and|&)[- ]?white\b|\bb&w\b|\bgr[ae]yscale\b|ขาวดำ/i.test(text)) out.color = "black";
    if (!out.color && COLORFUL.test(text)) out.color = "rainbow";
    if (!out.color && OTHER_COLOR.test(t)) out.color = "other";
    if (ABOUT_FONT.test(text)) {
      const at = text.search(ABOUT_FONT), near = text.slice(Math.max(0, at - 45), at + 70), hit = FONT_FIND.find(function (f) { return edge(f[0]).test(near) && !(f[1] === "bold" && /\bbold\b/i.test(f[0]) && !/\bbold(?:er)?\s+(?:font|typeface|letter)/i.test(near)); });
      if (hit) out.font = hit[1];
      else if (OTHER_FONT.test(text)) out.font = "other";
    } else if (/times new roman|comic sans|calligraph|ตัวเขียน/i.test(text)) out.font = /times/i.test(text) ? "serif" : /comic/i.test(text) ? "handwritten" : "calligraphy";
    if (BIGGER.test(text)) out.size = "large"; else if (SMALLER.test(text)) out.size = "small";
    if (OTHER_LOOK.test(text)) out.look = "other";
    else {
      const bare = text.replace(/[^.!?\n]{0,20}(?:fonts?|typefaces?|ฟอนต์|ฟ้อนต์|ฟอนท์|ตัวอักษร|ตัวหนังสือ)[^.!?\n]{0,20}/gi, " ");
      const hit = LOOK_FIND.find(function (l) {
        const w = l[0], thai = THAI.test(w);
        return (thai ? new RegExp("(?:แบบ|สไตล์|ให้ดู|ดู|ธีม|ดีไซน์|โทน|ให้)\\s*(?:มัน|มันดู|ดู)?\\s*(?:" + w + ")", "i") :
          new RegExp("\\b(?:" + w + ")\\s+(?:look|style|design|layout|theme|vibe|feel|looking)\\b|\\b(?:looks?|style|design|theme|make (?:it|this|that|the pdf|them)|more|something)\\s*(?:look|like|be|is|:|=|to be|more|a bit|really|super|very|a|an|kinda|less boring and)*\\s+(?:" + w + ")\\b", "i")).test(bare);
      });
      if (hit) out.look = hit[1];
    }
    return out;
  }
  const any = function (s) { return !!s && Object.keys(s).length > 0; };

  /* The source with the Style line it will keep. A wish in the person's
     message (o.said) wins, then the model's own line, then how the file
     looked before (o.before, its source), then what suits it. PDFs always
     get one; Word, PowerPoint and Excel only when somebody asked. */
  function settle(source, o) {
    o = o || {};
    const s = split(source), was = o.before ? split(o.before).spec : null, want = o.asked || asked(o.said), pdf = o.kind === "pdf";
    if (!pdf && !any(want) && !s.spec && !was) return source;
    const others = (o.others || []).map(function (t) { return typeof t === "string" ? split(t).spec : t; });
    const mine = s.spec || {}, now = Object.assign({}, was || {}, mine);
    const held = want.look && want.look !== "other" ? want.look : mine.look || (was && was.look) || "";
    let spec = pdf && !(was && was.look) ? Object.assign(pick(s.rest, o.name, { look: held, others: others }), now) : now;
    if (mine.font && !mine.title && !(was && was.title)) spec.title = mine.font;
    ["color", "size"].forEach(function (k) { if (want[k] && want[k] !== "other") spec[k] = want[k]; });
    if (want.look) {
      const next = want.look === "other" ? pick(s.rest, o.name, { others: others.concat([now]) }) : pick(s.rest, o.name, { look: want.look });
      if (want.look === "other" && next.look === now.look) next.look = now.look === "magazine" ? "bold" : "magazine";
      spec = Object.assign({}, spec, { look: next.look }, want.font ? {} : { title: next.title, font: next.font }, want.look === "other" && !want.color ? { color: next.color } : {});
    }
    if (want.color === "other") { const list = SUITS.other.concat(SUITS.travel).map(row).map(function (r) { return r.color; }).filter(function (c) { return c !== now.color; }); spec.color = list[hash((now.color || "") + s.rest.slice(0, 60)) % list.length]; }
    if (want.font && want.font !== "other") { spec.font = want.font; spec.title = want.font; }
    if (want.font === "other") { const all = ["modern", "serif", "geometric", "easy", "slab", "rounded", "official"], at = all.indexOf(now.font); spec.font = spec.title = all[(at + 1 + hash(s.rest.slice(0, 60)) % (all.length - 1)) % all.length]; if (spec.font === now.font) spec.font = spec.title = all[(at + 1) % all.length]; }
    return line(spec) + "\n\n" + s.rest;
  }

  /* ================= the page ================= */

  /* the font files a document needs: only the letters it has */
  function files(spec, text) {
    const keys = [spec.font || "modern"];
    if (spec.title && spec.title !== keys[0]) keys.push(spec.title);
    const sets = ["latin"].concat(WIDER.test(text) ? ["ext"] : [], THAI.test(text) ? ["thai"] : []);
    return [].concat.apply([], keys.map(function (k) { return [].concat.apply([], [400, 700].map(function (w) { return sets.map(function (s) { return { font: k, weight: w, set: s, file: k + "-" + (w === 400 ? "regular" : "bold") + "-" + s + ".woff2" }; }); })); }));
  }
  const RANGE = { latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215", ext: "U+0100-0130,U+0132-0151,U+0154-02BA,U+1E00-1EFF,U+20A0-20AB,U+20AD-20C0", thai: "U+02D7,U+0303,U+0331,U+0E01-0E5B,U+200C-200D,U+25CC" };
  function faces(spec, text, get) {
    return files(spec, text).map(function (f) { const b = get(f.file); return b ? '@font-face{font-family:"Lumina ' + f.font + '";font-weight:' + f.weight + ";font-style:normal;src:url(data:font/woff2;base64," + b + ') format("woff2");unicode-range:' + RANGE[f.set] + "}" : ""; }).join("");
  }

  const vars = function (t, u) { return "--a:#" + t.a + ";--d:#" + t.d + ";--f:#" + t.f + ";--n:#" + t.n + ";--t:#" + t.t + ";--m:#" + t.m + ";--g:#" + t.g + ";--b:#" + t.b + ";--g2:#" + u.g + ";--t2:#" + u.t + ";--m2:#" + u.m; };
  const PAGE = {
    clean: "header{border-bottom:2.25pt solid var(--g);padding-bottom:10pt;margin-bottom:16pt}h1{color:var(--d)}h2{color:var(--a)}h3{color:var(--d)}th{background:var(--t);color:var(--d);border-bottom:1.5pt solid var(--g)}blockquote{background:var(--t2);border-radius:6pt}",
    bold: "header{background:var(--f);color:var(--n);border-radius:11pt;padding:25pt 26pt 23pt;margin-bottom:20pt;border-bottom:7pt solid var(--g2)}header.solo{border-bottom:0}h1{font-size:29pt;color:var(--n)}.sub{color:var(--n)}h2{font-size:17pt;color:var(--d);border-left:5pt solid var(--g2);padding-left:9pt}h3{color:var(--a)}th{background:var(--f);color:var(--n);border-bottom:0}tbody tr:nth-child(even) td{background:var(--t)}blockquote{background:var(--t2);border-left:5pt solid var(--g2);border-radius:0 7pt 7pt 0}",
    report: "header{border-top:4.5pt solid var(--g);border-bottom:.75pt solid var(--line);padding:15pt 0 13pt;margin-bottom:18pt}h1{font-size:28pt;color:var(--d)}.sub{color:var(--a)}h2{color:var(--d);border-bottom:.75pt solid var(--g);padding-bottom:3pt}h3{color:var(--a)}table{border-top:1.5pt solid var(--d);border-bottom:1.5pt solid var(--d)}th{color:var(--d);border-bottom:.75pt solid var(--d)}tbody tr:last-child td{border-bottom:0}blockquote{border-left:2.5pt solid var(--g2);padding:3pt 0 3pt 13pt;font-style:italic;color:var(--d)}",
    magazine: "header{margin-bottom:18pt}header::before{content:\"\";display:block;width:52pt;height:7pt;background:var(--g2);margin-bottom:13pt}h1{font-size:36pt;line-height:1.14;color:var(--b)}h1:lang(th){line-height:1.32}.sub{font-size:14pt;color:var(--d)}.lead{font-size:1.14em;color:var(--d)}h2{font-size:19pt;color:var(--d)}h2::before{content:\"\";display:block;width:24pt;height:3pt;background:var(--g2);margin-bottom:5pt}h3{color:var(--a)}th{color:var(--a);border-bottom:2pt solid var(--g2)}tbody tr:nth-child(odd) td{background:var(--t)}blockquote{border-top:1.5pt solid var(--g2);border-bottom:1.5pt solid var(--g2);padding:11pt 4pt;font:700 1.3em/1.4 var(--title);color:var(--b)}blockquote:lang(th){line-height:1.6}",
    playful: "header{background:var(--t);border:2pt dashed var(--g);border-radius:20pt;padding:20pt 24pt 19pt;margin-bottom:18pt;text-align:center}h1{font-size:28pt;color:var(--b)}.sub{color:var(--d)}h2{display:table;font-size:15pt;background:var(--f);color:var(--n);border-radius:30pt;padding:3pt 15pt 4pt;margin-bottom:8pt}h3{color:var(--a)}strong{color:var(--a)}li::marker{color:var(--b);font-size:1.2em}table{border-collapse:separate;border-spacing:0;border:1.5pt solid var(--g);border-radius:11pt;overflow:hidden}th{background:var(--f);color:var(--n);border-bottom:0}td{border-bottom:1pt dashed var(--m)}tbody tr:last-child td{border-bottom:0}blockquote{background:var(--t);border-radius:16pt;padding:11pt 16pt}",
    elegant: "header{text-align:center;border-top:.75pt solid var(--g2);border-bottom:3pt double var(--g2);padding:20pt 12pt 17pt;margin-bottom:20pt}header:lang(th){padding-top:28pt}h1{font-size:31pt;color:var(--d)}.sub{color:var(--a)}h2{text-align:center;font-size:18pt;color:var(--a)}h2::after{content:\"\";display:block;width:38pt;border-bottom:1.25pt solid var(--g2);margin:5pt auto 7pt}h3{color:var(--d)}th{color:var(--a);border-top:.75pt solid var(--g2);border-bottom:.75pt solid var(--g2)}tbody tr:last-child td{border-bottom:.75pt solid var(--g2)}blockquote{text-align:center;font-style:italic;color:var(--d);padding:8pt 30pt}",
    minimal: "header{margin-bottom:24pt}h1{font-size:27pt;color:var(--ink)}h1::before{content:\"\";display:block;width:15pt;height:15pt;background:var(--f);margin-bottom:12pt}h2{font-size:13.5pt;color:var(--ink);border-top:.75pt solid var(--line);padding-top:10pt;margin-top:20pt}h3{color:var(--a)}th{color:var(--soft);border-bottom:1pt solid var(--ink)}blockquote{border-left:2pt solid var(--g);padding:2pt 0 2pt 13pt}",
    notes: "header{margin-bottom:17pt}h1{display:inline;font-size:28pt;line-height:1.5;color:var(--d);background:linear-gradient(#fff 60%,var(--m2) 60%)}header .sub{margin-top:6pt}section.s{border-left:3.5pt solid var(--g);padding-left:13pt;margin:12pt 0 15pt}section.s>:last-child,section.s>.k:last-child>:last-child{margin-bottom:0}h2{display:table;font-size:15pt;margin-top:0;background:var(--m);color:var(--d);border-radius:5pt;padding:2pt 10pt 3pt;margin-bottom:7pt}h3{color:var(--a)}strong{background:var(--m);border-radius:2.5pt;padding:0 2pt}h1 strong,h2 strong,th strong{background:none}th{background:var(--m);color:var(--d);border-bottom:0}blockquote{background:var(--t);border:1pt dashed var(--g);border-radius:8pt}"
  };
  /* looks where each part of the document gets its own color */
  const EACH = { playful: 1, notes: 1 };

  function css(spec, t, land) {
    const k = SIZES[spec.size] || 1, look = PAGE[spec.look] ? spec.look : "clean", f = spec.font || "modern", h = spec.title || f, tn = t.tones, two = tn[1] || tn[0], pt = function (n) { return Math.round(n * k * 100) / 100 + "pt"; };
    /* sizes are for the title font too: some are drawn bigger than others */
    const hk = function (n) { return Math.round(n * FONTS[h].k * (k > 1 ? 1.06 : 1) * 100) / 100 + "pt"; };
    const own = PAGE[look].replace(/font-size:(\d[\d.]*)pt/g, function (m, n) { return "font-size:" + hk(+n); });
    const last = 'Calibri,"Helvetica Neue","Segoe UI",Arial,"Leelawadee UI",Thonburi,"Noto Sans Thai",sans-serif';
    return "@page{size:A4" + (land ? " landscape" : "") + ";margin:0.85in 0.95in}:root{--ink:#" + t.INK + ";--soft:#" + t.SOFT + ";--line:#" + t.LINE + ";--title:\"Lumina " + h + "\"," + last + ";" + vars(tn[0], two) + "}" +
      (EACH[look] ? tn.map(function (q, i) { return ".s" + i + "{" + vars(q, tn[(i + 1) % tn.length]) + "}"; }).join("") : "") +
      "body{font:400 " + pt(11 * FONTS[f].k) + "/1.55 \"Lumina " + f + "\"," + last + ";background:#fff;overflow-wrap:break-word}:lang(th){line-height:1.7}strong,th,h1,h2,h3,h4,h5{font-weight:700}main{max-width:" + (land ? "10in" : "6.7in") + ";margin:0 auto}" +
      ".k,header,h2,h3,h4,h5{break-inside:avoid}h1,h2,h3,h4,h5{font-family:var(--title);line-height:1.27;break-after:avoid;margin:0}:is(h1,h2,h3,h4,h5):lang(th){line-height:1.42}h1{font-size:" + hk(26) + ";text-wrap:balance}.sub{font-size:1.16em;color:var(--soft);margin:5pt 0 0}h2{font-size:" + hk(16.5) + ";margin:19pt 0 6pt}h3{font-size:" + hk(13) + ";margin:14pt 0 4pt}h4{font-size:" + hk(11.5) + ";margin:11pt 0 3pt}h5{font-size:" + hk(11) + ";color:var(--soft);margin:9pt 0 2pt}" +
      "p{margin:0 0 8pt;orphans:2;widows:2}.with{break-after:avoid}ul,ol{margin:0 0 9pt;padding-left:18pt}li{margin:0 0 3.5pt}li::marker{color:var(--a)}li>ul,li>ol{margin:3.5pt 0 0}.todo{list-style:none;padding-left:0}.todo li{padding-left:18pt;text-indent:-18pt}.todo li::before{content:\"☐\";display:inline-block;width:18pt;text-indent:0;color:var(--soft)}.todo li.yes::before{content:\"☑\";color:var(--a)}" +
      "table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:.92em;line-height:1.42;margin:5pt 0 14pt;font-variant-numeric:tabular-nums}table:lang(th){line-height:1.6}table.small{font-size:.82em}th{text-align:left;vertical-align:bottom}td{border-bottom:.5pt solid var(--line);vertical-align:top}th,td{padding:5pt 7pt}tr{break-inside:avoid}.total td{font-weight:700;border-top:1pt solid var(--soft)}" +
      "a{color:var(--a)}blockquote{margin:10pt 0 13pt;padding:9pt 13pt;break-inside:avoid}pre{font:9.5pt/1.45 Consolas,Menlo,monospace;background:#" + t.PALE + ";border:.5pt solid var(--line);border-radius:5pt;padding:9pt 11pt;margin:8pt 0 12pt;white-space:pre-wrap}hr{border:0;border-top:.75pt solid var(--line);margin:14pt 0}figure{margin:9pt 0 15pt;break-inside:avoid}.cut{break-before:page}" + own +
      "@media screen{main{padding:28px 22px 48px}.cut{border-top:1px dashed var(--line);margin:24px 0}}@media screen and (max-width:520px){table{table-layout:auto}h1{font-size:" + hk(look === "magazine" ? 25 : 21) + "}" + (look === "bold" || look === "playful" ? "header{padding-left:16pt;padding-right:16pt}" : "") + "}";
  }

  /* what the menus offer */
  const MENU = { looks: Object.keys(LOOKS), fonts: Object.keys(FONTS), colors: ["red", "coral", "orange", "amber", "green", "forest", "teal", "sky", "blue", "navy", "purple", "pink", "burgundy", "brown", "charcoal", "rainbow"] };

  D.style = { split: split, line: line, asked: asked, any: any, settle: settle, pick: pick, kindOf: kindOf, theme: theme, tones: tones, contrast: contrast, colorsOf: colorsOf, fontOf: fontOf, lookOf: lookOf, files: files, faces: faces, css: css, each: EACH, LOOKS: Object.keys(LOOKS), FONTS: FONTS, BOLD: BOLD, COLORS: COLORS, SUITS: SUITS, RAINBOW: RAINBOW, MENU: MENU };
  if (node) module.exports = D;
})(typeof window !== "undefined" ? window : this);
