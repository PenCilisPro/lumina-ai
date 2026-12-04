// Preloaded into the Node server (`node -r`): sends every call the server would make to the real
// internet (NVIDIA, DuckDuckGo, GitHub) to the mock instead, so Node and Rust see identical upstreams.
const MOCK = process.env.E2E_MOCK;
const real = globalThis.fetch;
globalThis.fetch = function (input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const map = [
    ["https://integrate.api.nvidia.com/v1", MOCK + "/nvidia"],
    ["https://ai.api.nvidia.com/v1/genai/", MOCK + "/genai/"],
    ["https://html.duckduckgo.com/html/", MOCK + "/ddg"],
    ["https://api.github.com", MOCK + "/github"],
  ];
  for (const [from, to] of map) if (url.startsWith(from)) return real(to + url.slice(from.length), init);
  return real(input, init);
};
