/* ==========================================================================
   Lumina AI — Central Configuration
   --------------------------------------------------------------------------
   Lumina talks to YOUR backend. No API keys live in the frontend — the
   backend holds provider credentials and proxies requests to your provider.

   BACKEND CONTRACT
     POST {backend.chatUrl}
       body: {
         model:            "<model id from LUMINA_CONFIG.models>",
         messages:         [{ role: "system"|"user"|"assistant", content }],
         stream:           true|false,
         temperature:      0..2,
         max_tokens:       number,
         reasoning_effort: "low"|"medium"|"high"|"xhigh",
         deep_think:       true|false
       }
       response: OpenAI chat-completions compatible.
         stream=true  -> SSE  "data: {choices:[{delta:{content}}]}" ... "data: [DONE]"
         stream=false -> JSON { choices:[{ message:{ content } }] }

     GET {backend.testUrl}  (optional) -> 200 { ok: true } used by Test Connection

   To change what "Light/Medium/High/Extra High/Ultra Brain" send, edit the `effort`
   strings in thinkingLevels below.
   ========================================================================== */

window.LM = window.LM || {};

const LUMINA_CONFIG = {

  /* ------------------------------------------------------------------
   * 1) BACKEND  <<< POINT THIS AT YOUR SERVER >>>
   *    Relative URL ("...") = same origin as the app.
   *    Absolute URL ("https://api.example.com/api/chat") for a separate host.
   * ------------------------------------------------------------------ */
  backend: {
    chatUrl: "/api/chat",
    testUrl: "/api/health",
    usageUrl: "/api/usage",
    deleteAccountUrl: "/api/account/delete",
    shareUrl: "/api/share"
  },

  /* ------------------------------------------------------------------
   * RUNNER — your own VM for Lumina Code on the web (runner/SETUP.md).
   * Empty = the web Code tab is chat-only. On Vercel, set the env var
   * LUMINA_RUNNER_URL instead; the build writes it here.
   * ------------------------------------------------------------------ */
  runnerUrl: "",

  /* ------------------------------------------------------------------
   * BILLING — checkout links for the Upgrade buttons (js/plans.js has
   * the plans and limits). Paste a payment link per plan, e.g. a Stripe
   * Payment Link. Empty = the button reads "Checkout opens soon".
   * Paying does NOT change a plan by itself: the plan is the Supabase
   * user's app_metadata.plan, set by a payment webhook or by hand.
   * ------------------------------------------------------------------ */
  billing: {
    checkout: { pro: "", max: "", ultra: "" }
  },

  /* ------------------------------------------------------------------
   * 2) MODELS
   *    Map each Lumina model name to the model ID your backend expects.
   *    The backend is responsible for routing these to the real provider.
   * ------------------------------------------------------------------ */
  models: {
    "Lumina Comet 1.0": "lumina-comet",
    "Lumina Aurora 1.0": "lumina-aurora",
    "Lumina Eclipse 1.0": "lumina-eclipse",
    "Lumina Flash 1.5": "lumina-flash",
    "Lumina Aurora 2.0": "lumina-aurora-2",
    "Lumina Eclipse 3.0": "lumina-eclipse-3"
  },

  /* Models listed under "More models" in the picker (collapsed by default) */
  moreModels: ["Lumina Flash 1.5"],

  /* Older models. Hidden until the user turns on Settings → General →
     "Show legacy models"; then listed under "More models". A chat that
     already uses one keeps showing it either way.                     */
  legacyModels: ["Lumina Aurora 2.0", "Lumina Eclipse 3.0"],

  /* Short descriptions shown in the model picker popup.
     Keys must match the model names above.
     NOTE: lumina-code, lumina-code-fast and lumina-guard
     are NOT chat models — they live only in the Lumina Code tab and are
     routed by server/server.js.                                       */
  modelDescriptions: {
    "Lumina Comet 1.0": "Fast everyday conversations",
    "Lumina Aurora 1.0": "Balanced intelligence, speed, and reasoning",
    "Lumina Eclipse 1.0": "Thinks before it answers and checks its work",
    "Lumina Flash 1.5": "Fast and smarter: plans, checks, then answers",
    "Lumina Aurora 2.0": "Legacy · the original Aurora",
    "Lumina Eclipse 3.0": "Legacy · the original Eclipse, no thinking stream"
  },

  /* Old model names found in a user's localStorage are renamed
     automatically to the keys above when Lumina starts.               */
  legacyModelNames: {
    "Lumina Pro 2.0": "Lumina Aurora 1.0",
    "Lumina Ultra 3.0": "Lumina Eclipse 1.0",
    "Lumina Code 1.0": "Lumina Aurora 1.0",
    "Lumina Flash 1.0": "Lumina Flash 1.5"
  },

  /* ------------------------------------------------------------------
   * 3) DEFAULTS
   * ------------------------------------------------------------------ */
  defaults: {
    model: "Lumina Aurora 1.0",
    thinking: "medium"
  },

  /* Max output tokens per AI response (sent to the backend)            */
  maxTokens: 4096,

  /* Hard request timeout in milliseconds
     (NVIDIA free-tier queues can hold requests for a minute or more)   */
  requestTimeout: 180000,

  /* A chat sends as many of its messages as the model can hold. On a call
     only this many, so that the answer starts at once.                  */
  callMessages: 30,

  /* Context window per backend model id, in tokens. The server measures
     what NVIDIA's endpoint really takes (server/windows.js) and those
     numbers are used instead; these are for before the first answer.    */
  contextWindows: {
    "lumina-comet": 1048576,
    "lumina-aurora": 1048576,
    "lumina-eclipse": 1048576,
    "lumina-flash": 1048576,
    "lumina-aurora-2": 1048576,
    "lumina-eclipse-3": 1048576,
    "lumina-code": 1048576,
    "lumina-code-fast": 1048576,
    "lumina-guard": 1048576,
    default: 1048576
  },

  version: "3.65"   /* shown as "Beta 3.6": small update +.05, big update next .0 */
};

/* --------------------------------------------------------------------
 * 4) THINKING LEVELS — the slider's five stops.
 *    `effort` is the value sent as reasoning_effort. Change the strings
 *    to whatever your backend understands (e.g. map xhigh -> "high"
 *    for an OpenAI-compatible pass-through).
 * ------------------------------------------------------------------ */
LUMINA_CONFIG.thinkingLevels = {
  light:  { label: "Low",        effort: "low",    desc: "Fast responses with minimal reasoning" },
  medium: { label: "Medium",     effort: "medium", desc: "Balanced speed and reasoning" },
  high:   { label: "High",       effort: "high",   desc: "Deep reasoning for complex tasks" },
  xhigh:  { label: "Extra High", effort: "xhigh",  desc: "Maximum reasoning effort" },
  /* no higher model setting exists: this adds room to think and a second go at the answer (ULTRA_TOKENS, EFFORT_PROMPTS in server/shared.js) */
  ultra:  { label: "Ultra Brain", effort: "ultra", desc: "Much more room to think, and solves it twice. Slower" }
};
LUMINA_CONFIG.thinkingOrder = ["light", "medium", "high", "xhigh", "ultra"];

/* --------------------------------------------------------------------
 * 5) SKILLS — none are built in. People install their own from a file,
 *    a link or pasted text (Settings → Skills); see js/skills.js. A skill
 *    is turned on from the composer's "+" menu or by typing "/" and its name.
 * ------------------------------------------------------------------ */

/* --------------------------------------------------------------------
 * 6) LUMINA CODE MODELS — the picker in the Lumina Code status bar.
 *    key -> { name, id, desc, tagline, placeholder, placeholderShort }. `id` must exist in
 *    server/shared.js → MODELS. The key is what settings.code.model
 *    stores and what `/model <key>` accepts. Order here = menu order.
 * ------------------------------------------------------------------ */
LUMINA_CONFIG.codeModels = {
  code: {
    name: "Lumina Code 1.0",
    id: "lumina-code",
    desc: "Build, debug, refactor and explain code",
    tagline: "builds, fixes and explains code",
    placeholder: "Ask Lumina Code to build, debug, or explain…",
    placeholderShort: "Ask Lumina Code…"
  },
  fast: {
    name: "Lumina Code Fast 1.0",
    id: "lumina-code-fast",
    desc: "Quicker answers for small edits and questions",
    tagline: "fast coding assistant",
    placeholder: "Ask Lumina Code Fast for a quick fix or answer…",
    placeholderShort: "Ask Lumina Code Fast…"
  },
  guard: {
    name: "Lumina Guard 1.0",
    id: "lumina-guard",
    desc: "Defensive security, code audits and CTFs",
    tagline: "cybersecurity assistant",
    placeholder: "Ask Lumina Guard to audit, harden, or explain…",
    placeholderShort: "Ask Lumina Guard…"
  }
};

/* Expose as the single global config */
LM.config = LUMINA_CONFIG;

