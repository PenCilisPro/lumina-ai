/* THROWAWAY (never merged): which free web lookups answer from Vercel. No keys, fixed questions only. */
"use strict";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
async function go(name, url, init, cut) {
  const t = Date.now();
  try {
    const r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(12000) }, init));
    const s = await r.text();
    return { name, status: r.status, ms: Date.now() - t, size: s.length, type: r.headers.get("content-type"), body: s.slice(0, cut || 1500) };
  } catch (e) { return { name, ms: Date.now() - t, error: String(e && e.cause && e.cause.message || e) }; }
}
function rpc(url, method, params) {
  return [url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || {} }) }];
}
module.exports = async function (req, res) {
  const u = new URL(req.url, "http://x");
  const qs = ["claude opus 5.6 sonnet 5.6 benchmarks", "prime minister of Thailand now", "นายกรัฐมนตรีไทยคนปัจจุบัน"];
  const q = qs[Number(u.searchParams.get("q")) || 0];
  const set = u.searchParams.get("s") || "a";
  let out;
  if (set === "a") out = await Promise.all([
    go("ddg", "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q), { headers: { "User-Agent": UA, Accept: "text/html" } }, 600),
    go("exa-list", ...rpc("https://mcp.exa.ai/mcp", "tools/list"), 3000),
    go("parallel-list", ...rpc("https://search.parallel.ai/mcp", "tools/list"), 5000),
    go("wiki", "https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exchars=400&gsrsearch=" + encodeURIComponent(q), { headers: { "User-Agent": "LuminaAI/1.0 (chat app)" } }, 1200)
  ]);
  else out = await Promise.all([
    go("exa", ...rpc("https://mcp.exa.ai/mcp", "tools/call", { name: "web_search_exa", arguments: { query: q, numResults: 6 } }), 9000),
    go("parallel", ...rpc("https://search.parallel.ai/mcp", "tools/call", { name: "web_search", arguments: { objective: q, search_queries: [q] } }), 9000)
  ]);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ q, out }, null, 1));
};
