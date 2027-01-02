/* A stand-in for the Lumina backend, for the CLI tests: /api/health,
   /api/usage and a streamed /api/chat answer. PORT (default 8811). */
"use strict";
const http = require("http");

const ANSWER = "Here's a quick **Node** script that counts lines:\n\n" +
  "```js\nconst fs = require(\"fs\");\nconsole.log(fs.readFileSync(process.argv[2], \"utf8\").split(\"\\n\").length);\n```\n\n" +
  "## How it works\n\n- it reads the whole file\n- it splits on new lines\n\n" +
  "| Size | Approach |\n|---|---|\n| Small | readFileSync |\n| Large | readline |\n\nภาษาไทย ก็แสดงได้ 中文 too.";

/* "plan a trip" gets questions, then a checklist; "Keep going" does the rest (js/jobs.js) */
const WORK = "Stay near the station, it saves about an hour every day, and the trains start at five.";
function answerTo(j) {
  const last = j.messages[j.messages.length - 1].content;
  if (!j.jobs) return ANSWER;
  if (j.jobs.left) return "```steps\n" + j.jobs.steps.map(function (s) { return "- " + s; }).join("\n") + "\n```\n\n" + j.jobs.left.map(function (n) { return "[[step " + n + "]]\n## " + j.jobs.steps[n - 1] + "\n" + WORK; }).join("\n\n");
  if (/plan a trip/.test(last)) return "Happy to. A few questions first.\n\n```ask\nQ: Who is coming?\n- Just me\n- Friends: slower mornings\n- ครอบครัว\n\nQ: What matters most? (pick any)\n- Food\n- Temples\n- Nature\n```";
  if (/Who is coming|best guess/.test(last)) return "```steps\n- Where to stay\n- Day one\n- Budget\n```\n\n[[step 1]]\n## Where to stay\n" + WORK + "\n\n[[step 2]]\n## Day one\n" + WORK + " " + WORK;
  return ANSWER;
}

function start(port) {
  const server = http.createServer(function (req, res) {
    if (req.url === "/api/health") { res.end("{\"ok\":true}"); return; }
    if (req.url === "/api/usage") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ plan: process.env.PLAN || "pro", email: "pencil@example.com", used: 3, limit: 50 }));
      return;
    }
    if (req.url === "/api/chat") {
      let body = "";
      req.on("data", function (d) { body += d; });
      req.on("end", function () {
        const j = JSON.parse(body);
        server.lastChat = j;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const parts = answerTo(j).match(/[\s\S]{1,9}/g);
        let i = 0;
        const t = setInterval(function () {
          if (i < parts.length) res.write("data: " + JSON.stringify({ choices: [{ delta: { content: parts[i++] } }] }) + "\n\n");
          else { clearInterval(t); res.end("data: [DONE]\n\n"); }
        }, j.jobs && parts.length < 90 && answerTo(j) !== ANSWER ? 40 : 15);
      });
      return;
    }
    res.statusCode = 404; res.end();
  });
  return new Promise(function (r) { server.listen(port || 0, "127.0.0.1", function () { r(server); }); });
}

module.exports = { start: start, ANSWER: ANSWER };
if (require.main === module) start(Number(process.env.PORT) || 8811).then(function (s) { console.log("mock on " + s.address().port); });
