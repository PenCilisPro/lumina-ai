/* Fills the iPhone app's string catalog (ios/Lumina/Localizable.xcstrings)
   from the website's language packs, so the app speaks the same 17
   languages with the same wording.

   Every string literal in ios/Lumina/**\/*.swift that is also a website
   key (tools/i18n/keys.txt) gets the website's translations. Strings
   already in the catalog keep their translations; missing languages are
   filled in. Strings the website doesn't have are listed at the end:
   they show in English until translated.

   Run:  node tools/i18n/ios.js                                          */
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const catalogPath = path.join(root, "ios", "Lumina", "Localizable.xcstrings");
const keys = fs.readFileSync(path.join(__dirname, "keys.txt"), "utf8").split("\n").filter(function (l) { return l !== ""; });
const index = new Map(keys.map(function (k, i) { return [k, i + 1]; }));

/* website pack -> Xcode language code */
const LANGS = { bn: "bn", de: "de", es: "es", fr: "fr", hi: "hi", id: "id", it: "it", ja: "ja", ko: "ko",
  pl: "pl", pt: "pt", ru: "ru", th: "th", tr: "tr", vi: "vi", "zh-CN": "zh-Hans" };

const packs = {};
Object.keys(LANGS).forEach(function (lang) {
  const dict = {};
  fs.readFileSync(path.join(__dirname, lang + ".txt"), "utf8").split("\n").forEach(function (l) {
    const m = /^(\d+)\|(.*)$/.exec(l);
    if (m) dict[+m[1]] = m[2];
  });
  packs[lang] = dict;
});

function swiftFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(function (e) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return swiftFiles(p);
    return /\.swift$/.test(e.name) ? [p] : [];
  });
}

const literals = new Set();
swiftFiles(path.join(root, "ios", "Lumina")).forEach(function (f) {
  const src = fs.readFileSync(f, "utf8");
  const re = /"((?:[^"\\\n]|\\.)*)"/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[1].indexOf("\\(") >= 0) continue; /* interpolated */
    literals.add(m[1].replace(/\\"/g, "\"").replace(/\\n/g, "\n").replace(/\\\\/g, "\\"));
  }
});

const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
let added = 0;
let filled = 0;
const untranslated = [];

function fill(key) {
  const n = index.get(key);
  if (!n) return false;
  const entry = catalog.strings[key] || (catalog.strings[key] = {});
  entry.localizations = entry.localizations || {};
  Object.keys(LANGS).forEach(function (lang) {
    const value = packs[lang][n];
    const code = LANGS[lang];
    if (value && !entry.localizations[code]) {
      entry.localizations[code] = { stringUnit: { state: "translated", value: value } };
      filled++;
    }
  });
  return true;
}

/* Strings with a number or a name in them: Xcode's key -> the website's.
   The website's {names} become %1$lld, %2$@ … in the key's own order. */
const FORMATS = {
  "Question %lld of %lld": "Question {n} of {total}",
  "%lld of %lld done": "{n} of {total} done",
  "Asked %lld questions": "Asked {n} questions",
  "Keep going: %@": "Keep going: {parts}"
};
Object.keys(FORMATS).forEach(function (key) {
  const web = FORMATS[key], n = index.get(web);
  const names = web.match(/\{\w+\}/g), kinds = key.match(/%(?:lld|@)/g);
  if (!n) throw new Error("not a website key: " + web);
  const entry = catalog.strings[key] || (catalog.strings[key] = {});
  entry.localizations = entry.localizations || {};
  Object.keys(LANGS).forEach(function (lang) {
    if (!packs[lang][n] || entry.localizations[LANGS[lang]]) return;
    const value = names.reduce(function (v, name, i) { return v.split(name).join(names.length > 1 ? kinds[i].replace("%", "%" + (i + 1) + "$") : kinds[i]); }, packs[lang][n]);
    entry.localizations[LANGS[lang]] = { stringUnit: { state: "translated", value: value } };
    filled++;
  });
});

literals.forEach(function (s) {
  if (!/[A-Za-z]/.test(s) || s.length < 2) return;
  const had = !!catalog.strings[s];
  if (fill(s)) { if (!had) added++; }
});
Object.keys(catalog.strings).forEach(fill);

/* likely UI text with no website translation (for the report only) */
literals.forEach(function (s) {
  if (!index.has(s) && !catalog.strings[s] && /^[A-Z][a-z].* [a-z]/.test(s) && s.length < 140 && !/[{}\\/]/.test(s)) {
    untranslated.push(s);
  }
});

const sorted = {};
Object.keys(catalog.strings).sort().forEach(function (k) { sorted[k] = catalog.strings[k]; });
catalog.strings = sorted;
fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + "\n");

console.log("catalog: " + Object.keys(sorted).length + " strings, " + added + " added, " + filled + " translations filled");
console.log("no website translation (" + untranslated.length + "):");
untranslated.sort().forEach(function (s) { console.log("  " + s); });
