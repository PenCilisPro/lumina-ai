// Builds ios/Lumina/Resources/skills-catalog.json from js/skills-builtin.js and js/market.js.
// Run from the repo root: node ios/scripts/gen-skills-catalog.js .
const fs = require("fs"), vm = require("vm"), path = require("path");
const root = process.argv[2];
const ctx = { window: {}, document: {}, localStorage: { getItem() { return null; } }, console };
ctx.window = ctx; ctx.LM = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, "js/skills-builtin.js"), "utf8"), ctx);
ctx.LM.ui = { escapeHtml: (s) => s };
vm.runInContext(fs.readFileSync(path.join(root, "js/market.js"), "utf8"), ctx);
const src = fs.readFileSync(path.join(root, "js/market.js"), "utf8");
const cats = [...src.matchAll(/\{ id: "(\w+)", label: "([^"]+)" \}/g)].map(m => ({ id: m[1], label: m[2] }));
const out = {
  builtin: ctx.LM.skillsBuiltin.map(s => ({ id: s.id, name: s.name, description: s.description, prompt: s.prompt })),
  categories: cats,
  market: ctx.LM.market.SKILLS.map(s => {
    const o = { id: s.id, cat: s.cat, by: s.by, color: s.color, label: s.label, desc: s.desc };
    if (s.prompt) o.prompt = s.prompt; else o.url = s.url;
    return o;
  })
};
fs.writeFileSync(path.join(root, "ios/Lumina/Resources/skills-catalog.json"), JSON.stringify(out, null, 1) + "\n");
console.log(out.builtin.length, "built in,", out.market.length, "in market,", cats.length, "categories");
