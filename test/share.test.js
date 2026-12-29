"use strict";
const test = require("node:test");
const assert = require("node:assert");
const shares = require("../server/shares");

test("cleanMessages keeps only user/assistant text and counts files", function () {
  const r = shares.cleanMessages([
    { role: "system", content: "secret system prompt" },
    { role: "user", content: "hi ![me](data:image/png;base64," + "A".repeat(400) + ")", attachments: [{ name: "passport.png", dataUrl: "data:..." }] },
    { role: "assistant", content: "hello", reasoning: "private thoughts", via: "x", tools: ["gmail"] },
    { role: "assistant", content: "", error: "upstream 500" }
  ]);
  assert.strictEqual(r.count, 2);
  assert.deepStrictEqual(r.messages[1], { role: "assistant", content: "hello" });
  assert.strictEqual(r.messages[0].files, 1);
  assert.ok(!JSON.stringify(r).includes("passport"));
  assert.ok(!JSON.stringify(r).includes("data:image"));
  assert.ok(!JSON.stringify(r).includes("secret system prompt"));
  assert.ok(!JSON.stringify(r).includes("private thoughts"));
});

test("cleanMessages refuses a chat with no reply", function () {
  assert.ok(shares.cleanMessages([{ role: "user", content: "hi" }]).error);
  assert.ok(shares.cleanMessages([]).error);
  assert.ok(shares.cleanMessages(null).error);
});

test("ids are unguessable shapes only", function () {
  assert.ok(shares.ID_RE.test(require("crypto").randomBytes(16).toString("base64url")));
  assert.ok(!shares.ID_RE.test("abc"));
  assert.ok(!shares.ID_RE.test("../../etc/passwd/aaaaaaaaaaaaaaaa"));
});

test("publicOrigin uses forwarded host and refuses odd hosts", function () {
  delete process.env.LUMINA_PUBLIC_URL;
  assert.strictEqual(shares.publicOrigin({ "x-forwarded-host": "lumina.example.com", "x-forwarded-proto": "https" }), "https://lumina.example.com");
  assert.strictEqual(shares.publicOrigin({ host: "localhost:3000" }), "http://localhost:3000");
  assert.strictEqual(shares.publicOrigin({ host: "evil.com/<script>" }), "");
});

test("the page escapes shared text and runs no scripts", function () {
  const html = shares.renderShare({
    id: "A".repeat(22), title: "<img src=x onerror=alert(1)>", model: "Lumina Aurora 1.0",
    created_at: "2026-12-14T00:00:00Z",
    messages: [
      { role: "user", content: "<script>alert(1)</script>" },
      { role: "assistant", content: "**bold** and `code`\n\n```js\nconst a = 1;\n```" }
    ]
  }, "https://lumina.example.com");
  assert.ok(!/<script/i.test(html));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("<strong>bold</strong>"));
  assert.ok(html.includes('og:image" content="https://lumina.example.com/assets/share-card.png"'));
  assert.ok(html.includes("Try Lumina"));
  assert.ok(html.includes("noindex"));
});
