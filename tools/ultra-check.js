"use strict";
/* Temporary: opens the website in Chrome, on phone and computer sizes, light and dark,
   against a pretend model, and looks at the effort slider in Lumina and Lumina Bot. */
const fs = require("fs"), path = require("path");
const { chromium } = require("playwright-core");
const OUT = process.argv[2], SITE = "http://localhost:8399/index.html";
fs.mkdirSync(OUT, { recursive: true });
let bad = 0, n = 0;
const lines = [];
const check = (name, ok, d) => { n++; if (!ok) bad++; const l = (ok ? "ok   " : "FAIL ") + name + (ok ? "" : "  " + JSON.stringify(d)); lines.push(l); console.log(l); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function one(browser, size, theme) {
  const phone = size === "phone", tag = size + "-" + theme;
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 2, serviceWorkers: "block" });
  const seen = [], errors = [];
  await ctx.route("**/*.js", async (r) => {
    const x = await r.fetch();
    const b = (await x.text()).replace(/url:\s*"https:\/\/[^"]*supabase\.co"/, 'url:""').replace(/anonKey:\s*"[^"]*"/, 'anonKey:""');
    await r.fulfill({ response: x, body: b });
  });
  await ctx.route("**/api/**", async (r) => {
    if (!/\/api\/chat/.test(r.request().url())) return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    try { seen.push(JSON.parse(r.request().postData())); } catch (e) { /* no body */ }
    const c = (t) => "data: " + JSON.stringify({ choices: [{ delta: { content: t } }] }) + "\n\n";
    return r.fulfill({ status: 200, contentType: "text/event-stream", body: c("Sure, ") + c("done.") + "data: [DONE]\n\n" });
  });
  await ctx.addInitScript((t) => { if (!localStorage.getItem("lumina.settings.v1")) localStorage.setItem("lumina.settings.v1", JSON.stringify({ appearance: { theme: t }, bot: { checkIn: "off" } })); }, theme === "light" ? "light" : "lumina-dark");
  const p = await ctx.newPage();
  p.on("pageerror", (e) => /docs-files\.js/.test(e.stack) || errors.push(String(e.stack || e)));
  const ready = async (view) => {
    await p.waitForFunction(() => window.LM && LM.app && LM.bot && LM.chat, null, { timeout: 20000 });
    await p.evaluate((v) => { LM.account.canSpace = () => true; LM.app.switchView(v); }, view);
    await sleep(700);
  };
  for (const [view, mount, input, button] of [["chat", "#model-dd", "#composer-input", "#composer-send"], ["bot", "#bot-effort", "#bot-input", "#bot-send"]]) {
    const w = tag + " " + view + ": ";
    try {
      await p.goto(SITE); await ready(view);
      const hi = await p.$('.bm-sheet button:has-text("Hi, Lumi")'); if (view === "bot" && hi) { await hi.click(); await sleep(900); }
      if (view === "bot" && !(await p.isVisible(input))) { const c = await p.$(".bot-item"); if (c) { await c.click(); await sleep(600); } }
      await p.click(mount + " .mp-btn", { timeout: 5000 }); await sleep(400);
      const lv = () => p.$eval(mount + " .mp-level", (x) => x.textContent);
      const tr = await p.$eval(mount + " .mp-track", (x) => { const r = x.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; });
      check(w + "five stops", (await p.$$(mount + " .mp-stop")).length === 5);
      await p.mouse.click(tr.x + 17 + (tr.w - 34) * 0.75, tr.y); await sleep(1300);
      check(w + "Extra High keeps its own look", (await lv()) === "Extra High" && await p.$eval(mount, (x) => x.classList.contains("is-max") && !x.classList.contains("is-ultra")), await lv());
      await p.screenshot({ path: path.join(OUT, view + "-" + tag + "-extra.png") });
      await p.mouse.click(tr.x + tr.w - 14, tr.y); await sleep(1300);
      check(w + "the last stop is Ultra Brain", (await lv()) === "Ultra Brain", await lv());
      const cut = await p.$eval(mount + " .mp-views", (x) => { const m = x.querySelector(".mp-main"); return [x.clientHeight, m.offsetHeight]; });
      check(w + "nothing in the panel is cut off", cut[0] >= cut[1], cut);
      const glow = await p.$eval(mount, (x) => { const c = x.closest(".composer"); return getComputedStyle(c).boxShadow; });
      check(w + "the message box glows", /26px/.test(glow), glow);
      const c = await p.$eval(mount + " .mp-level", (x) => getComputedStyle(x).color);
      check(w + "its name is red", c === (theme === "light" ? "rgb(209, 26, 42)" : "rgb(255, 90, 95)"), c);
      const box = await p.$eval(mount + " .mp-panel", (x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight, document.documentElement.scrollWidth]; });
      check(w + "the panel fits", box[0] >= 0 && box[1] >= 0 && box[2] <= box[4] && box[3] <= box[5] && box[6] <= box[4], box);
      await p.screenshot({ path: path.join(OUT, view + "-" + tag + "-ultra.png") });
      await p.keyboard.press("Escape"); await sleep(300);
      await p.screenshot({ path: path.join(OUT, view + "-" + tag + "-closed.png") });
      await p.fill(input, "plan my week please");
      await p.click(button, { timeout: 5000 }); await sleep(2500);
      const sent = seen.filter((s) => JSON.stringify(s).includes("plan my week please")).map((s) => s.reasoning_effort);
      check(w + "a message sends ultra", sent[0] === "ultra", seen.map((s) => s.reasoning_effort));
      seen.length = 0;
      await p.reload(); await ready(view);
      check(w + "still Ultra Brain after a reload", (await lv()) === "Ultra Brain", await lv());
    } catch (e) {
      check(w + "ran through", false, String(e).slice(0, 400));
      await p.screenshot({ path: path.join(OUT, view + "-" + tag + "-error.png") });
    }
  }
  check(tag + ": no page errors", !errors.length, errors.slice(0, 3));
  await ctx.close();
}

(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  await Promise.all([["phone", "light"], ["phone", "dark"], ["computer", "light"], ["computer", "dark"]].map((a) => one(b, a[0], a[1]).catch((e) => check(a.join(" "), false, String(e)))));
  await b.close();
  lines.push(n - bad + " of " + n);
  console.log(lines[lines.length - 1]);
  fs.writeFileSync(path.join(OUT, "results.txt"), lines.join("\n") + "\n");
})();
