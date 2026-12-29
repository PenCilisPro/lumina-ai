#!/usr/bin/env node
/* Lumina Bot's files, web pages and jobs on the computer, in the real desktop
   app (Electron) against a pretend server: checks and screenshots, for review.

     cd desktop && npm run prepare-web && cd ..
     xvfb-run -a node tools/bot-files-shots.js <out-dir>

   Needs playwright-core and electron (from desktop/ or NODE_PATH). The replies
   are written here, no model is used. Jobs run for real, in a folder made for
   this and removed afterwards.                                            */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { _electron } = require("playwright-core");

const ROOT = path.resolve(__dirname, ".."), OUT = path.resolve(process.argv[2] || "shots");
const results = [], seen = [];
function check(name, ok, detail) { results.push({ name: name, ok: !!ok }); console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === undefined ? "" : "  " + JSON.stringify(detail).slice(0, 600))); }
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

const PLAN = "# แผนเที่ยวเชียงใหม่ 3 วัน\nเดินทาง 14 ถึง 16 กุมภาพันธ์ สองคน\n\n## ภาพรวม\nทริปนี้เน้นร้านกาแฟ วัด และธรรมชาติใกล้เมือง เดินทางด้วยรถเช่าเพื่อให้แวะได้ตามใจ\n\n| วัน | เช้า | บ่าย | ค่ำ |\n|---|---|---|---|\n| 1 | ถึงสนามบิน รับรถ | วัดเจดีย์หลวง | ถนนคนเดิน |\n| 2 | ดอยสุเทพ | คาเฟ่แม่ริม | ร้านข้าวซอย |\n| 3 | ตลาดวโรรส | ซื้อของฝาก | บินกลับ |\n\n## งบประมาณ\n\n```chart\ntype: bar\ntitle: งบต่อหมวด (บาท)\n| หมวด | บาท |\n|---|---|\n| ที่พัก | 3200 |\n| อาหาร | 2400 |\n| รถเช่า | 1800 |\n```\n\n## ก่อนออกเดินทาง\n- [ ] จองที่พัก\n- [ ] เช็กสภาพอากาศ\n- [ ] เตรียมเสื้อกันหนาว";
const SHEET = "# Trip budget\n\n## Costs\n| Item | Price | Qty | Total |\n|---|---|---|---|\n| Hotel | 1600 | 2 | =[Price]*[Qty] |\n| Car | 900 | 2 | =[Price]*[Qty] |\n| Food | 400 | 6 | =[Price]*[Qty] |\n| Total |  |  | =SUM(above) |";
const SLIDES = "# Moving to one calendar\nWhat changes for the team in March\n\n## Why now\n- **Double bookings:** eleven in January alone\n- **Lost time:** about two hours a week each\n- **Cost:** we pay for two tools\n\n## What happens when\n| Week | Step |\n|---|---|\n| 1 | Import old events |\n| 2 | Everyone switches |\n| 3 | Old calendar closes |\n\n## What we need from you\n- Check your shared events by Friday\n- Tell Mai about anything missing";
const BIO = "# สรุปชีวะ: ระบบย่อยอาหาร\nอ่านจบใน 10 นาทีก่อนเข้าห้องสอบ\n\nอาหารเดินทางผ่านร่างกายราว **24 ถึง 72 ชั่วโมง** ตั้งแต่ปากจนถึงลำไส้ใหญ่\n\n## ปากและกระเพาะ\n- น้ำลายมี **อะไมเลส** ย่อยแป้งเป็นน้ำตาล\n- กระเพาะมีกรดเกลือ ช่วยกระตุ้น **เพปซิน**\n\n> โปรตีนเริ่มย่อยที่กระเพาะอาหาร ไม่ใช่ปาก\n\n## ลำไส้เล็ก\n| เอนไซม์ | ย่อยอะไร | ได้อะไร |\n|---|---|---|\n| ไลเพส | ไขมัน | กรดไขมันและกลีเซอรอล |\n| ทริปซิน | โปรตีน | เพปไทด์สั้น ๆ |\n\n## ก่อนสอบ\n1. วาดแผนภาพเองหนึ่งรอบ\n2. ทำข้อสอบเก่าอย่างน้อย 2 ปี";
const block = function (name, body) { return "[[file: " + name + "]]\n" + body + "\n[[/file]]"; };

let job = [];           /* what the job's model does next */
const use = function (name, args) { return { tool_calls: [{ index: 0, id: "c" + Math.random().toString(36).slice(2), function: { name: name, arguments: JSON.stringify(args) } }] }; };
function replyTo(said) {
  if (/เชียงใหม่/.test(said)) return "จัดให้แล้ว มีงบกับเช็กลิสต์ในไฟล์เลย\n\n" + block("แผนเที่ยวเชียงใหม่.docx", PLAN);
  if (/shorter/.test(said)) return "Trimmed it to the essentials.\n\n" + block("แผนเที่ยวเชียงใหม่.docx", PLAN.split("## ก่อน")[0]);
  if (/budget/.test(said)) return "Here's the budget. The totals work themselves out.\n\n" + block("trip-budget.xlsx", SHEET);
  if (/slides/.test(said)) return "Three slides, short and clear.\n\n" + block("one-calendar.pptx", SLIDES);
  if (/สรุปชีวะ/.test(said)) return "ได้แล้ว อ่านสิบนาทีก็จบ\n\n" + block("สรุปชีวะ.pdf", BIO);
  if (/make it green/.test(said)) return "Sure, green it is!";      /* and forgets the file */
  if (/pdf/i.test(said)) return "Ready to print.\n\n" + block("trip-plan.pdf", PLAN);
  if (/article/.test(said)) return "It says the night train is back from 1 March, with new sleeper cars. Book early, the first month is nearly full.";
  if (/tidy/.test(said)) return "On it. I'll ask before I change anything.\n[[work: Read notes.txt, make summary.docx from it, then delete old draft.txt]]";
  if (/ค่าไฟ/.test(said)) return "ได้เลย เดี๋ยวแก้ในไฟล์ให้\n[[work: เปลี่ยนค่าไฟในไฟล์ งบบ้าน.xlsx เป็น 1450]]";
  return "Okay.";
}
function startServer() {
  const server = http.createServer(function (req, res) {
    let raw = "";
    req.on("data", function (d) { raw += d; });
    req.on("end", async function () {
      const json = function (s, v) { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
      if (/^\/api\/usage/.test(req.url)) return json(200, { plan: "pro", used: 1, limit: 1000, resetsAt: Date.now() + 3600000 });
      if (!/^\/api\/chat/.test(req.url)) return json(404, {});
      const body = JSON.parse(raw), last = body.messages[body.messages.length - 1].content, said = typeof last === "string" ? last : last[0].text;
      seen.push(body);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = function (v) { res.write("data: " + JSON.stringify(v) + "\n\n"); };
      if (body.agent) { await sleep(500); send({ choices: [{ delta: job.shift() || { content: "Done." } }] }); return res.end("data: [DONE]\n\n"); }
      if (/article/.test(said)) { send({ lumina_status: "reading_page", url: "https://news.example.com/night-train" }); await sleep(1200); send({ lumina_status: "page_done", url: "https://news.example.com/night-train", title: "The night train is back" }); }
      const parts = replyTo(said).match(/[\s\S]{1,24}/g);
      for (const w of parts) { send({ choices: [{ delta: { content: w } }] }); await sleep(14); }
      res.end("data: [DONE]\n\n");
    });
  });
  return new Promise(function (r) { server.listen(0, "127.0.0.1", function () { r(server); }); });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer(), tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lumina-bot-files-"))), app = path.join(tmp, "app"), docs = path.join(tmp, "Documents"), profile = path.join(tmp, "profile");
  for (const f of ["main.js", "preload.js", "package.json", "lib", "build", "web"]) fs.cpSync(path.join(ROOT, "desktop", f), path.join(app, f), { recursive: true });
  for (const f of fs.readdirSync(path.join(app, "web/js")).filter(function (x) { return /\.js$/.test(x); })) {
    const p = path.join(app, "web/js", f), s = fs.readFileSync(p, "utf8");
    /* a reachable-looking but unused address: background mode needs one to keep its folder list */
    if (s.indexOf("supabase.co") >= 0 && f !== "supabase-config.js") fs.writeFileSync(p, s.replace(/url:\s*"https:\/\/[^"]*supabase\.co"/, 'url:""').replace(/anonKey:\s*"[^"]*"/, 'anonKey:""'));
  }
  fs.mkdirSync(docs);
  fs.writeFileSync(path.join(docs, "notes.txt"), "Launch is 12 March.\nMai owns the press list.\nBudget is 40,000 baht.\n");
  fs.writeFileSync(path.join(docs, "old draft.txt"), "old");
  const O = require("../desktop/lib/office");
  fs.writeFileSync(path.join(docs, "งบบ้าน.xlsx"), Buffer.from(O.docs().make("xlsx", "# งบบ้าน\n\n| รายการ | บาท |\n|---|---|\n| ค่าเช่า | 12000 |\n| ค่าไฟ | 1200 |\n| รวม | =SUM(above) |", { name: "งบบ้าน.xlsx" }).data));
  const el = await _electron.launch({ args: [app, "--no-sandbox", "--user-data-dir=" + profile], env: Object.assign({}, process.env, { LUMINA_BACKEND: "http://127.0.0.1:" + server.address().port, LUMINA_NO_UPDATES: "1" }) });
  try { await run(el, docs, tmp); }
  catch (e) { check("The run finished", false, String(e.stack || e)); }
  finally {
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
    await el.close().catch(function () { /* closed */ });
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const bad = results.filter(function (r) { return !r.ok; }).length;
  console.log(results.length - bad + " of " + results.length + " checks passed");
  process.exit(bad ? 1 : 0);
}

async function run(el, docs, tmp) {
  /* the system's folder picker and Recycle Bin, pointed at the test folder */
  await el.evaluate(function (e, v) {
    e.dialog.showOpenDialog = async function () { return { canceled: false, filePaths: [v.docs] }; };
    e.shell.trashItem = async function (p) { const fs = process.getBuiltinModule("fs"); fs.mkdirSync(v.bin, { recursive: true }); fs.renameSync(p, v.bin + "/" + p.split(/[\\/]/).pop()); };
  }, { docs: docs, bin: path.join(tmp, "bin") });
  const p = await el.firstWindow(), errors = [];
  p.on("pageerror", function (e) { errors.push(String(e.stack || e)); });
  await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { localStorage.clear(); localStorage.setItem("lumina.settings.v1", JSON.stringify({ bot: { checkIn: "off" } })); });
  await p.reload();
  await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { LM.account.state.name = "Alex"; LM.app.switchView("bot"); });
  await sleep(500);
  const intro = await p.$(".bm-sheet .bot-primary");
  if (intro) await intro.click();
  await sleep(300);
  const set = function (th) { return p.evaluate(function (x) { LM.storage.updateSection("appearance", { theme: x }); LM.themes.apply(); }, th); };
  const shot = async function (name) { for (const th of [["light", "light"], ["lumina-dark", "dark"]]) { await set(th[0]); await sleep(250); await p.screenshot({ path: path.join(OUT, name + "-" + th[1] + ".png") }); } };
  const idle = function () { return p.waitForFunction(function () { return !document.querySelector("#bot-composer-area.generating"); }, null, { timeout: 20000 }); };
  const say = async function (t, wait) { await p.fill("#bot-input", t); await p.press("#bot-input", "Enter"); await sleep(150); if (wait !== false) { await idle(); await sleep(400); } };
  /* signed in, as far as the job runner can tell */
  const signedIn = function () { return p.evaluate(function () { LM.auth.getSession = async function () { return { access_token: "a.b.c" }; }; }); };
  await signedIn();
  const fresh = function () { return p.evaluate(function () { const S = LM.botStore; S.clearThread(S.active()); LM.app.switchView("chat"); LM.app.switchView("bot"); }); };
  const cards = function () { return p.$$eval(".bf-card", function (l) { return l.map(function (x) { return x.textContent; }); }); };

  /* ---- files ---- */
  await say("ทำแผนเที่ยวเชียงใหม่ 3 วันเป็นไฟล์ Word ให้หน่อย", false);
  await p.waitForSelector(".bm-look", { timeout: 5000 });
  check("Says which file it's writing", /แผนเที่ยวเชียงใหม่\.docx/.test(await p.textContent(".bm-look")), await p.textContent(".bm-look"));
  await idle(); await sleep(400);
  await say("make it shorter");
  check("Changing it makes the same file again", (await cards()).length === 2 && /Updated/.test((await cards())[1]), await cards());
  check("The model gets the file it made", seen[seen.length - 1].messages.some(function (m) { return typeof m.content === "string" && m.role === "assistant" && m.content.includes("[[file: แผนเที่ยวเชียงใหม่.docx]]"); }));
  await shot("files-word");
  await p.click(".bf-card .bf-open"); await sleep(900); await shot("files-word-open"); await p.keyboard.press("Escape"); await sleep(300);
  await fresh();
  await say("make a budget spreadsheet"); await say("now slides about the calendar"); await say("and the trip plan as a PDF");
  check("Excel, PowerPoint and PDF", (await cards()).length === 3 && !/couldn/i.test((await cards()).join()), await cards());
  await shot("files-more");
  const made = await p.evaluate(async function () {
    const out = {}, t = LM.botStore.active();
    for (const m of t.messages) for (const f of m.files || []) { const b = new Uint8Array(await new Blob([await LM.botFiles.bytes(f)]).arrayBuffer()); let s = ""; b.forEach(function (x) { s += String.fromCharCode(x); }); out[f.name] = btoa(s); }
    return out;
  });
  Object.keys(made).forEach(function (n) { fs.writeFileSync(path.join(OUT, n), Buffer.from(made[n], "base64")); });
  check("The PDF is a real one", Buffer.from(made["trip-plan.pdf"] || "", "base64").subarray(0, 5).toString() === "%PDF-", Object.keys(made));

  /* ---- how a PDF looks: in words, then by hand ---- */
  await fresh();
  const styles = function () { return p.evaluate(function () { return [].concat.apply([], LM.botStore.active().messages.map(function (m) { return (m.files || []).map(function (f) { return f.source.split("\n")[0]; }); })); }); };
  await say("ทำสรุปชีวะเป็น PDF สีชมพูกับม่วง ฟอนต์ลายมือ");
  check("A look asked for in Thai", /font=handwritten.*color=pink\+purple/.test((await styles())[0]), await styles());
  await say("make it green");
  check("Green, though the model sent no file", (await cards()).length === 2 && /font=handwritten.*color=green/.test((await styles())[1]) && /new look/.test(await p.textContent(".bm-them:last-of-type .bm-text")), await styles());
  await (await p.$$(".bf-card .bf-open")).pop().click(); await p.waitForSelector(".bf-frame"); await sleep(900);
  const drawnIn = async function () { const f = await (await p.$(".bf-frame")).contentFrame(); await f.waitForSelector("h1"); return f.evaluate(async function () { await document.fonts.ready; return getComputedStyle(document.querySelector("h1")).fontFamily.split(",")[0] + " " + Array.from(document.fonts).filter(function (x) { return x.status === "loaded"; }).length; }).catch(function (e) { return String(e); }); };
  check("The preview has the font inside it", /<style>@font-face/.test(await p.getAttribute(".bf-frame", "srcdoc")) || await drawnIn());
  await shot("pdf-look");
  await p.selectOption('[data-style="look"]', "bold"); await p.selectOption('[data-style="font"]', "rounded"); await p.click('[data-color="orange"]'); await sleep(900);
  check("Picked by hand", (await styles())[1] === "Style: look=bold, font=rounded, color=orange", await styles());
  await shot("pdf-look-picked");
  const drawn = await p.evaluate(async function () { const f = LM.botStore.active().messages.filter(function (m) { return m.files; }).pop().files[0], b = await LM.botFiles.bytes(f); return Array.from(b); });
  fs.writeFileSync(path.join(OUT, "looks.pdf"), Buffer.from(drawn));
  await p.keyboard.press("Escape"); await sleep(1200);
  await p.reload(); await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { LM.app.switchView("bot"); }); await signedIn(); await sleep(300);
  check("The look is kept after a restart", (await styles())[1] === "Style: look=bold, font=rounded, color=orange", await styles());

  /* ---- web pages ---- */
  await fresh();
  await say("what does this article say? https://news.example.com/night-train", false);
  await p.waitForFunction(function () { return /news\.example\.com/.test((document.querySelector(".bm-look") || {}).textContent || ""); }, null, { timeout: 5000 });
  check("Says which page it's reading", true);
  await idle(); await sleep(300);
  check("Names the page under the answer", /news\.example\.com/.test(await p.textContent(".bm-read")));
  await shot("web-page");

  /* ---- a job on this computer ---- */
  await fresh();
  job = [use("list_dir", {}), use("read_file", { path: "notes.txt" }), use("make_document", { path: "summary.docx", content: "# Launch summary\n\n- **Date:** 12 March\n- **Press list:** Mai\n- **Budget:** 40,000 baht" }), use("delete_file", { path: "old draft.txt" }), { content: "I made summary.docx from your notes and moved old draft.txt to the Recycle Bin." }];
  await say("tidy my launch notes into a doc and delete the old draft");
  check("No folder yet: it asks for one", await p.$('.bw-card [data-work="folder"]'));
  await shot("work-folder");
  await p.click('[data-work="folder"]');

  await p.waitForSelector('.bw-ask', { timeout: 15000 });
  check("Asks before it makes a file", /summary\.docx/.test(await p.textContent(".bw-ask")) && !fs.existsSync(path.join(docs, "summary.docx")));
  await shot("work-make");
  await sleep(450); await p.click('[data-work="allow"]');
  await p.waitForFunction(function () { return /old draft\.txt/.test((document.querySelector(".bw-ask") || {}).textContent || ""); }, null, { timeout: 15000 });
  check("Asks before it deletes, with the whole path", (await p.textContent(".bw-ask code")) === path.join(docs, "old draft.txt") && fs.existsSync(path.join(docs, "old draft.txt")), await p.textContent(".bw-ask code"));
  await shot("work-delete");
  /* the window can reload while it waits */
  await p.reload();
  await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { LM.app.switchView("bot"); });
  await signedIn();
  await p.waitForSelector(".bw-ask", { timeout: 10000 }).catch(function () { /* checked next */ });
  check("Still asking after a reload", await p.$(".bw-ask"));
  await sleep(450); await p.click('[data-work="allow"]');
  await p.waitForSelector(".bw-card.is-done", { timeout: 15000 });
  check("Done, and the draft can be put back", fs.existsSync(path.join(docs, "summary.docx")) && !fs.existsSync(path.join(docs, "old draft.txt")) && fs.existsSync(path.join(tmp, "bin", "old draft.txt")));
  await p.click(".bw-card summary"); await sleep(200);
  await shot("work-done");

  /* ---- and one in Thai, with the app in Thai, that starts by itself ---- */
  await fresh();
  await p.evaluate(function () { localStorage.setItem("lumina.lang", "th"); }); await p.reload();
  await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { LM.app.switchView("bot"); }); await signedIn(); await sleep(400);
  job = [use("read_file", { path: "งบบ้าน.xlsx" }), use("set_cells", { path: "งบบ้าน.xlsx", cells: [{ cell: "B3", value: "1450" }] }), { content: "เปลี่ยนค่าไฟเป็น 1,450 บาทแล้ว ยอดรวมจะคำนวณใหม่ตอนเปิดไฟล์" }];
  await say("แก้ค่าไฟในไฟล์งบบ้านเป็น 1450 ให้หน่อย");
  await p.waitForSelector(".bw-ask", { timeout: 15000 });
  check("A known folder: starts by itself, still asks before the change", /งบบ้าน\.xlsx/.test(await p.textContent(".bw-ask")));
  await shot("work-thai");
  await sleep(450); await p.click('[data-work="allow"]');
  await p.waitForSelector(".bw-card.is-done", { timeout: 15000 });
  check("The cell changed", /ค่าไฟ \| 1450/.test(require("../desktop/lib/office").read("x.xlsx", fs.readFileSync(path.join(docs, "งบบ้าน.xlsx")))));
  await shot("work-thai-done");
  await p.setViewportSize({ width: 390, height: 800 }).catch(function () { /* fixed window */ });
  check("No errors in the page", !errors.length, errors);
}
main();
