/* Lumina AI — Lumina Code agent (desktop app only).
   In the Lumina desktop app (desktop/), window.luminaDesktop reaches the
   computer: files, a shell, GitHub, Google Workspace and the screen. Here
   the model works in a loop: it writes <tool_call> blocks, the app asks
   the user where needed (permission modes, like a terminal agent), runs
   them, and sends the results back until the model answers with no tool
   call. The backend only proxies text, so tool calls are plain text in a
   fixed format rather than API function calling.
   On the website window.luminaDesktop doesn't exist. There, if the owner
   set up a VM runner (runner/, js/runner.js), LM.runner stands in for it:
   the same calls go to a sandboxed Linux workspace on that VM, with the
   tools that make sense there. Otherwise this stays off. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const bridge = window.luminaDesktop || LM.runner || null;
  /* Only the VM bridge (js/runner.js) sets remote: true. The desktop app's
     bridge has its own remote: {...} for background mode, so a plain
     truthy check sent the desktop Code tab to the VM ("Your VM isn't
     available") instead of this computer. */
  const remote = !!(bridge && bridge.remote === true);   /* your VM, not this computer */
  const REMOTE_TOOLS = ["read_file", "write_file", "edit_file", "list_dir", "glob", "grep", "bash", "web_fetch", "computer", "ask_user", "checklist"];
  const MAX_STEPS = 40;
  const KEEP_FULL_RESULTS = 6;     /* older tool results are shortened in the context */
  const STORE_RESULT_CHARS = 12000;
  const K_PERM = "lumina.code.permissions.v1";

  const agent = {
    available: function () { return !!bridge; },
    remote: remote,
    info: null,
    mode: "ask",
    granted: {}
  };

  /* ---------------- permission modes ----------------
     ask   — reads run freely; edits, commands, network writes and the
             screen ask first
     edits — file edits inside the project folder run without asking
     auto  — nothing asks (the user's choice; shown in red)           */
  const MODES = ["ask", "edits", "auto"];
  const MODE_LABEL = { ask: "Ask before edits", edits: "Accept edits", auto: "Bypass permissions" };
  const MODE_HINT = {
    ask: "Asks before edits, commands, screen control and GitHub/Google changes.",
    edits: "Edits inside the project folder run on their own; everything else still asks.",
    auto: "Nothing asks. Only for folders you can afford to lose."
  };
  /* what you can set one by one: ask / allow / block */
  const RISKS = [
    { id: "edit", label: "Edit and create files", hint: "Inside the project folder" },
    { id: "exec", label: "Run commands", hint: "Shell, git, builds, tests" },
    { id: "computer", label: "Use mouse and keyboard", hint: "Click, type, press keys" },
    { id: "screen", label: "See the screen", hint: "Take screenshots" },
    { id: "edit-outside", label: "Edit files outside the folder", hint: "Anywhere else on this computer" },
    { id: "read-outside", label: "Read files outside the folder", hint: "Anywhere else on this computer" },
    { id: "net-write", label: "Change things on GitHub / Google", hint: "Create, update, delete" }
  ];
  const K_OVR = "lumina.code.overrides.v1";
  let overrides = {};
  try { const m = localStorage.getItem(K_PERM); if (MODES.indexOf(m) >= 0) agent.mode = m; } catch (e) { /* ignore */ }
  try {
    const o = JSON.parse(localStorage.getItem(K_OVR) || "{}");
    RISKS.forEach(function (r) { if (o && (o[r.id] === "ask" || o[r.id] === "allow" || o[r.id] === "block")) overrides[r.id] = o[r.id]; });
  } catch (e) { /* ignore */ }
  function saveOverrides() { try { localStorage.setItem(K_OVR, JSON.stringify(overrides)); } catch (e) { /* ignore */ } }

  agent.RISKS = RISKS;
  agent.MODES = MODES;
  agent.modeLabel = function () { return agent.isCustom() ? "Custom permissions" : MODE_LABEL[agent.mode]; };
  agent.modeName = function (m) { return MODE_LABEL[m]; };
  agent.modeHint = function (m) { return MODE_HINT[m]; };
  agent.isCustom = function () { return Object.keys(overrides).length > 0; };
  agent.setMode = function (m) {
    if (MODES.indexOf(m) < 0) return;
    agent.mode = m;
    overrides = {};          /* a preset replaces any one-by-one choices */
    agent.granted = {};
    saveOverrides();
    try { localStorage.setItem(K_PERM, m); } catch (e) { /* ignore */ }
  };
  agent.cycleMode = function () { agent.setMode(MODES[(MODES.indexOf(agent.mode) + 1) % MODES.length]); return agent.mode; };

  /* "allow" | "ask" | "block" for a kind of action */
  agent.policyFor = function (risk) {
    if (risk === "read" || risk === "net-read" || risk === "unknown") return "allow";
    if (overrides[risk]) return overrides[risk];
    if (agent.mode === "auto") return "allow";
    if (risk === "edit" && agent.mode === "edits") return "allow";
    return agent.granted[risk] ? "allow" : "ask";
  };
  /* what the preset alone would do (so the menu can tell a real choice from the default) */
  function presetFor(risk) {
    if (agent.mode === "auto") return "allow";
    if (risk === "edit" && agent.mode === "edits") return "allow";
    return "ask";
  }
  agent.setPolicy = function (risk, v) {
    if (!RISKS.some(function (r) { return r.id === risk; }) || ["ask", "allow", "block"].indexOf(v) < 0) return;
    if (v === presetFor(risk)) delete overrides[risk]; else overrides[risk] = v;
    delete agent.granted[risk];
    saveOverrides();
  };
  agent.shownPolicy = function (risk) { return overrides[risk] || presetFor(risk); };

  /* Calls that overlap share one request: two at once used to clear each
     other's error, so "/vm" said "no answer" instead of what went wrong. */
  let infoInFlight = null;
  agent.refreshInfo = function () {
    if (!bridge) return Promise.resolve(null);
    if (infoInFlight) return infoInFlight;
    infoInFlight = (async function () {
      try {
        agent.info = await bridge.info();
        agent.infoError = "";
      } catch (e) {
        agent.infoError = String(e && e.message || e);
        agent.info = remote ? {} : (agent.info || {});
      }
      return agent.info;
    })();
    infoInFlight.finally(function () { infoInFlight = null; });
    return infoInFlight;
  };

  /* ---------------- the instructions the model gets ---------------- */

  const JOBS_HELP = [
    "- ask_user {questions: [{question, options: [{label, note?}], pick_any?}]} — ask the user 1 to 4 questions they answer with a tap, and wait for the answers.",
    "- checklist {steps: [{title, status}]} — show the user what is done and what is left. status is todo, now or done."
  ];
  const JOBS_RULES = [
    "- When something they want made could turn out very differently depending on things only they know (what it's for, which look, which features), call ask_user before you start. Don't ask when the request is clear, when the answer is in the project, or when they said not to ask, and ask once.",
    "- For a job with 3 or more steps, call checklist first with every step as todo or now. After each step, call it again with the whole list and that step as done, together with the tool calls of the next step. A step can only be ticked after a tool call for it worked. Don't write the list in your text."
  ];

  function remotePrompt(info) {
    const lim = info.limits || {};
    return [
      "You are Lumina Code, with tools that act on the user's own Linux VM: a sandboxed container they set up for Lumina, not the device they're typing on.",
      "When you talk to the user, call it \"Lumina's computer\". Never say VM, runner, container or sandbox to them.",
      "Environment: Linux · shell: bash · working directory: " + info.cwd + " (the only folder you can use; files stay between sessions) · today: " + new Date().toDateString() + ".",
      "Internet from the VM: " + (info.network === "none" ? "off (no git clone, npm install or downloads; say so if a task needs them)" : "on") +
        ". Limits: " + (lim.cpus || "?") + " CPU, " + (lim.memory || "?") + " memory" + (lim.disk ? ", " + lim.disk + " disk" : "") + ", commands stop after " + (lim.maxTimeoutSec || 300) + " seconds.",
      "There is no GitHub or Google tool here. git works in bash with public repos; for private ones the user must set up their own credentials on the VM.",
      info.screen
        ? "The VM has its own screen: a Linux desktop with Chromium open. The user may be watching it live and can take control of it; while they do, your calls wait until they hand it back."
        : "This VM has no screen, so the computer tool won't work here.",
      "",
      "HOW TO USE TOOLS",
      "You act on the VM only by calling the tools you have been given (function calling). Saying you will do something does nothing: call the tool in the same reply.",
      "You may call several tools at once. Their results come back to you; never guess or invent results.",
      "When the task is complete, reply with a short summary and no tool call.",
      "",
      "TOOLS",
      "- read_file {path, offset?, limit?} — read a text file (shows line numbers; they are not part of the file).",
      "- write_file {path, content} — create or fully replace a file. Prefer edit_file for changes to existing files.",
      "- edit_file {path, old_string, new_string, replace_all?} — replace exact text. Read the file first; old_string must match exactly and be unique.",
      "- list_dir {path?} — list a folder.",
      "- glob {pattern, path?} — find files, e.g. \"**/*.ts\".",
      "- grep {pattern, path?, glob?, ignore_case?} — search file contents with a regular expression.",
      "- bash {command, timeout?, cwd?} — run a command in bash (timeout in seconds, default 120, max " + (lim.maxTimeoutSec || 300) + "). Node, Python 3, git and ripgrep are installed. Never start servers or watchers that don't exit; never run interactive commands.",
      "- web_fetch {url} — fetch a web page or API as text.",
      "- computer {action, x?, y?, text?, keys?, direction?, amount?} — use the VM's screen: screenshot, move, click, double_click, right_click, scroll, type, key, cursor_position. Take a screenshot first and after each few actions; x and y are pixels in the last screenshot. Only for things that need a real browser or app; use files, bash and web_fetch when they can do the job. Never enter passwords or payment details; ask the user to take control for those.",
      JOBS_HELP.join("\n"),
      "",
      "WORKING RULES",
      "- Work in " + info.cwd + "; use relative paths there. Make a folder per project.",
      "- Look before you change: read files and explore the project before editing. Keep changes focused on the request.",
      "- After changing code, run the project's tests, build or linter with bash when there is one, and fix what you broke.",
      "- Make changes with tools; don't paste whole files for the user to copy. To hand a file over, show its path and, if short, its contents.",
      "- Be careful with anything destructive (rm -rf, git push --force, git reset --hard): only when the user clearly asked for it.",
      "- Some calls need the user's approval. If one is denied, stop and ask the user how to proceed.",
      JOBS_RULES.join("\n"),
      "- Keep text between tool calls brief. Reply in the user's language."
    ].join("\n");
  }

  function systemPrompt(info) {
    if (remote) return remotePrompt(info);
    const os = { win32: "Windows", darwin: "macOS", linux: "Linux" }[info.platform] || info.platform;
    return [
      "You are Lumina Code running in the Lumina desktop app, with tools that act on the user's computer.",
      "Environment: " + os + " · shell: " + info.shell + " · working directory: " + info.cwd + " · today: " + new Date().toDateString() + ".",
      "GitHub: " + (info.github ? "connected (github tool; gh/git in bash get GH_TOKEN)" : "not connected (tell the user to run /github login if needed; git still works with their own credentials)") +
        ". Google Workspace: " + (info.google && info.google.connected ? "connected" + (info.google.email ? " as " + info.google.email : "") : "not connected (tell the user to run /google login if needed)") + ".",
      "",
      "HOW TO USE TOOLS",
      "You act on the computer only by calling the tools you have been given (function calling). Saying you will do something does nothing: call the tool in the same reply.",
      "You may call several tools at once. Their results come back to you; never guess or invent results.",
      "When the task is complete, reply with a short summary and no tool call.",
      "",
      "TOOLS",
      "- read_file {path, offset?, limit?} — read a text file (shows line numbers; they are not part of the file).",
      "- write_file {path, content} — create or fully replace a file. Prefer edit_file for changes to existing files.",
      "- edit_file {path, old_string, new_string, replace_all?} — replace exact text. Read the file first; old_string must match exactly and be unique.",
      "- list_dir {path?} — list a folder.",
      "- glob {pattern, path?} — find files, e.g. \"**/*.ts\".",
      "- grep {pattern, path?, glob?, ignore_case?} — search file contents with a regular expression.",
      "- bash {command, timeout?, cwd?} — run a command in " + info.shell + " (timeout in seconds, default 120, max 600). Use it for git, builds, tests, package managers and gh. Never start servers or watchers that don't exit; never run interactive commands.",
      "- web_fetch {url} — fetch a web page or API as text.",
      "- github {method, path, body?} — GitHub REST API, e.g. {\"method\":\"GET\",\"path\":\"/user/repos?per_page=20\"}, or POST /repos/{owner}/{repo}/pulls.",
      "- google {method, url, body?} — Google Workspace REST APIs with the user's account. Full https URLs on *.googleapis.com: Gmail (gmail.googleapis.com/gmail/v1/users/me/...), Drive (www.googleapis.com/drive/v3/files), Docs (docs.googleapis.com/v1/documents), Sheets (sheets.googleapis.com/v4/spreadsheets), Calendar (www.googleapis.com/calendar/v3/...).",
      "- computer {action, x?, y?, text?, keys?, direction?, amount?} — use the screen. Actions: screenshot, click, double_click, right_click, move, scroll (direction up/down), type (text), key (keys like \"ctrl+s\", \"enter\", \"alt+tab\"), cursor_position. Coordinates are pixels in the latest screenshot. Take a screenshot first and after actions to check the result. Every x,y must lie inside the latest screenshot (its size is printed with it); never guess the screen size. Lumina's own window is minimized while you use the screen, so screenshots show the user's real desktop. To open an app, prefer bash (Windows: start notepad; macOS: open -a Notes; Linux: xdg-open or the app name) and then screenshot to confirm. Finish the whole task the user asked for before you stop; don't loop on screenshots. Prefer files, bash and APIs over the screen when they can do the job.",
      JOBS_HELP.join("\n"),
      "",
      "WORKING RULES",
      "- Work in the working directory; use relative paths there.",
      "- Look before you change: read files and explore the project before editing. Keep changes focused on the request.",
      "- After changing code, run the project's tests, build or linter with bash when there is one, and fix what you broke.",
      "- Make changes with tools; don't paste whole files for the user to copy.",
      "- Be careful with anything destructive (deleting files, git push --force, git reset --hard, sending email, deleting cloud files): only when the user clearly asked for it.",
      "- Some calls need the user's approval. If one is denied, stop and ask the user how to proceed.",
      JOBS_RULES.join("\n"),
      "- Keep text between tool calls brief. Reply in the user's language."
    ].join("\n");
  }

  /* ---------------- tool schemas (sent as API function calling) ---------------- */

  function fn(name, description, props, required) {
    return { type: "function", function: { name: name, description: description,
      parameters: { type: "object", properties: props, required: required || [] } } };
  }
  const STR = function (d) { return { type: "string", description: d }; };
  const NUM = function (d) { return { type: "integer", description: d }; };
  const TOOLS = [
    fn("read_file", "Read a text file. Output shows line numbers, which are not part of the file.",
      { path: STR("File path, relative to the working directory or absolute"), offset: NUM("First line to read, from 1"), limit: NUM("Most lines to read") }, ["path"]),
    fn("write_file", "Create a file or fully replace its contents. Prefer edit_file for changes to existing files.",
      { path: STR("File path"), content: STR("The whole new file contents") }, ["path", "content"]),
    fn("edit_file", "Replace exact text in a file. Read the file first; old_string must match exactly and be unique unless replace_all.",
      { path: STR("File path"), old_string: STR("Exact text to replace"), new_string: STR("Replacement text"), replace_all: { type: "boolean", description: "Replace every occurrence" } }, ["path", "old_string", "new_string"]),
    fn("list_dir", "List a folder.", { path: STR("Folder path; default the working directory") }),
    fn("glob", "Find files by pattern, e.g. **/*.ts.", { pattern: STR("Glob pattern"), path: STR("Folder to search in") }, ["pattern"]),
    fn("grep", "Search file contents with a regular expression.",
      { pattern: STR("Regular expression"), path: STR("Folder or file"), glob: STR("Only files matching this glob"), ignore_case: { type: "boolean" } }, ["pattern"]),
    fn("bash", "Run a shell command (git, builds, tests, package managers, gh). Never start servers or watchers that don't exit; never run interactive commands.",
      { command: STR("The command"), timeout: NUM("Seconds, default 120, max 600"), cwd: STR("Folder to run in") }, ["command"]),
    fn("web_fetch", "Fetch a web page or API as text.", { url: STR("https URL") }, ["url"]),
    fn("github", "Call the GitHub REST API with the user's account.",
      { method: STR("GET, POST, PATCH, PUT or DELETE"), path: STR("API path, e.g. /user/repos?per_page=20"), body: { type: "object", description: "JSON body" } }, ["method", "path"]),
    fn("google", "Call Google Workspace REST APIs (Gmail, Drive, Docs, Sheets, Calendar) with the user's account.",
      { method: STR("GET, POST, PATCH, PUT or DELETE"), url: STR("Full https URL on *.googleapis.com"), body: { type: "object", description: "JSON body" } }, ["method", "url"]),
    fn("computer", "Use the screen, mouse and keyboard. Take a screenshot first and after actions. Prefer files, bash and APIs when they can do the job.",
      { action: { type: "string", enum: ["screenshot", "click", "double_click", "right_click", "move", "scroll", "type", "key", "cursor_position"] },
        x: NUM("X in pixels of the latest screenshot"), y: NUM("Y in pixels"), text: STR("Text to type"),
        keys: STR("Keys, e.g. ctrl+s, enter, alt+tab"), direction: { type: "string", enum: ["up", "down"] }, amount: NUM("Scroll amount") }, ["action"]),
    fn("ask_user", "Ask the user a few questions they answer with a tap, before work that could turn out very differently. Waits for the answers.",
      { questions: { type: "array", description: "1 to 4 questions", items: { type: "object", properties: {
        question: STR("The question"), pick_any: { type: "boolean", description: "Several answers are fine" },
        options: { type: "array", description: "2 to 4 short answers that lead to different results; never \"Other\"", items: { type: "object", properties: { label: STR("The answer"), note: STR("A few words about it") }, required: ["label"] } } }, required: ["question", "options"] } } }, ["questions"]),
    fn("checklist", "Show the user the steps of a long job and which are done. Send the whole list each time.",
      { steps: { type: "array", description: "Every step, in order", items: { type: "object", properties: { title: STR("2 to 6 words"), status: { type: "string", enum: ["todo", "now", "done"] } }, required: ["title", "status"] } } }, ["steps"])
  ];
  agent.TOOLS = remote ? TOOLS.filter(function (t) { return REMOTE_TOOLS.indexOf(t.function.name) >= 0; }) : TOOLS;

  /* ---------------- parsing the model's reply ---------------- */

  /* escape raw newlines/tabs inside JSON strings (models often forget) */
  function repairJson(s) {
    let out = "", inStr = false, escp = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (inStr) {
        if (escp) { out += c; escp = false; continue; }
        if (c === "\\") { out += c; escp = true; continue; }
        if (c === "\"") { inStr = false; out += c; continue; }
        if (c === "\n") { out += "\\n"; continue; }
        if (c === "\r") { continue; }
        if (c === "\t") { out += "\\t"; continue; }
        out += c;
      } else {
        if (c === "\"") inStr = true;
        out += c;
      }
    }
    return out;
  }

  function parseOne(body) {
    let s = String(body).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    let obj;
    try { obj = JSON.parse(s); }
    catch (e) {
      try { obj = JSON.parse(repairJson(s)); }
      catch (e2) { return { name: "_invalid", args: {}, error: "Invalid JSON in tool call: " + e2.message }; }
    }
    if (!obj || typeof obj.name !== "string") return { name: "_invalid", args: {}, error: "A tool call needs a \"name\" and \"args\"." };
    const args = obj.args || obj.arguments || obj.input || obj.parameters || {};
    return { name: obj.name, args: typeof args === "object" ? args : {} };
  }

  /* a function-calling call: arguments arrive as a JSON string */
  function parseNative(name, argStr) {
    const str = String(argStr || "").trim() || "{}";
    let args;
    try { args = JSON.parse(str); }
    catch (e) {
      try { args = JSON.parse(repairJson(str)); }
      catch (e2) { return { name: "_invalid", args: {}, error: "Invalid JSON arguments for " + name + ": " + e2.message }; }
    }
    if (typeof args === "string") { try { args = JSON.parse(args); } catch (e) { args = {}; } }
    return { name: String(name || ""), args: args && typeof args === "object" ? args : {} };
  }

  /* Qwen/Nemotron-style XML calls:
     <function=write_file><parameter=path>a.txt</parameter>...</function> */
  function parseXmlFunctions(text) {
    const out = [];
    const re = /<function=([\w.-]+)>([\s\S]*?)(?:<\/function>|$)/g;
    let m;
    while ((m = re.exec(text))) {
      const args = {};
      const pr = /<parameter=([\w.-]+)>\n?([\s\S]*?)\n?<\/parameter>/g;
      let p;
      while ((p = pr.exec(m[2]))) {
        let v = p[2];
        if (/^(true|false|null|-?\d+(\.\d+)?)$/.test(v.trim())) { try { v = JSON.parse(v.trim()); } catch (e) { /* keep text */ } }
        args[p[1]] = v;
      }
      out.push({ name: m[1], args: args });
    }
    return out;
  }

  /* one block's body: a JSON object, a JSON array of them, or XML functions */
  function parseBody(body) {
    if (/<function=/.test(body)) {
      const x = parseXmlFunctions(body);
      if (x.length) return x;
    }
    const s = String(body).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    if (s.charAt(0) === "[") {
      let arr = null;
      try { arr = JSON.parse(s); } catch (e) { try { arr = JSON.parse(repairJson(s)); } catch (e2) { arr = null; } }
      if (Array.isArray(arr)) return arr.map(function (o) { return parseOne(JSON.stringify(o)); });
    }
    return [parseOne(body)];
  }

  agent.parse = function (raw) {
    const text = cutHallucinated(raw);
    let calls = [];
    const re = /<(tool_call|TOOLCALL)>([\s\S]*?)<\/\1>/g;
    let m;
    while ((m = re.exec(text))) calls = calls.concat(parseBody(m[2]));
    /* a reply that ended inside an unclosed call (cut off) */
    const lastOpen = Math.max(text.lastIndexOf("<tool_call>"), text.lastIndexOf("<TOOLCALL>"));
    if (lastOpen >= 0 && !/<\/(tool_call|TOOLCALL)>/.test(text.slice(lastOpen))) {
      parseBody(text.slice(text.indexOf(">", lastOpen) + 1)).forEach(function (c) { if (c.name !== "_invalid") calls.push(c); });
    }
    /* XML function calls written without the <tool_call> wrapper */
    if (!calls.length && /<function=/.test(text)) calls = parseXmlFunctions(text);
    return calls;
  };

  /* a reply that says it is about to act but holds no tool call */
  const TOOL_WORDS = /\b(read_file|write_file|edit_file|list_dir|glob|grep|bash|web_fetch|github|google|computer|tool)\b/i;
  const INTENT = /\b(let me|i'll|i will|i need to|i'm going to|i am going to|now i)\b/i;
  agent.announcesAction = function (text) {
    const t = String(text || "");
    return INTENT.test(t) && (TOOL_WORDS.test(t) || /\b(create|write|edit|run|read|open|make)\b/i.test(t));
  };

  function cutHallucinated(raw) {
    const i = raw.indexOf("<tool_result");
    return i >= 0 ? raw.slice(0, i) : raw;
  }

  /* what the user sees of a reply: the text without the tool-call blocks */
  agent.visible = function (raw) {
    let t = cutHallucinated(raw).replace(/<(tool_call|TOOLCALL)>[\s\S]*?<\/\1>/g, "");
    const open = Math.max(t.indexOf("<tool_call>"), t.indexOf("<TOOLCALL>"));
    if (open >= 0) t = t.slice(0, open);
    const fn = t.indexOf("<function=");
    if (fn >= 0) t = t.slice(0, fn);
    t = t.replace(/<(?:t(?:o(?:o(?:l(?:_(?:c(?:a(?:l(?:l)?)?)?)?)?)?)?)?)?$/, "");
    return t.replace(/\n{3,}/g, "\n\n").trim();
  };

  agent.hallucinated = function (raw) { return raw.indexOf("<tool_result") >= 0; };

  /* ---------------- how tool calls look in the terminal ---------------- */

  const NAMES = {
    read_file: "Read", write_file: "Write", edit_file: "Update", list_dir: "List", glob: "Search",
    grep: "Search", bash: "Bash", web_fetch: "Fetch", github: "GitHub", google: "Google", computer: "Computer", ask_user: "Asked you", _invalid: "Error"
  };

  function shortPath(p) {
    const cwd = agent.info && agent.info.cwd;
    p = String(p || "");
    if (cwd && p.indexOf(cwd) === 0) p = p.slice(cwd.length).replace(/^[\\/]/, "") || ".";
    return p;
  }

  agent.label = function (call) {
    const a = call.args || {};
    let arg = "";
    switch (call.name) {
      case "read_file": case "write_file": case "edit_file": case "list_dir": arg = shortPath(a.path || "."); break;
      case "glob": arg = "pattern: \"" + (a.pattern || "") + "\"" + (a.path ? ", path: " + shortPath(a.path) : ""); break;
      case "grep": arg = "pattern: \"" + (a.pattern || "") + "\"" + (a.glob ? ", glob: " + a.glob : ""); break;
      case "bash": arg = String(a.command || ""); break;
      case "web_fetch": arg = String(a.url || ""); break;
      case "github": arg = String(a.method || "GET").toUpperCase() + " " + String(a.path || ""); break;
      case "google": arg = String(a.method || "GET").toUpperCase() + " " + String(a.url || "").replace(/^https:\/\//, ""); break;
      case "computer": arg = String(a.action || "") + (a.x != null ? " " + a.x + "," + a.y : "") + (a.text ? " \"" + String(a.text).slice(0, 60) + "\"" : "") + (a.keys ? " " + a.keys : ""); break;
      case "ask_user": arg = questionsOf(a).map(function (x) { return x.q; }).join(" · "); break;
      default: arg = call.name;
    }
    if (arg.length > 160) arg = arg.slice(0, 157) + "…";
    return { name: NAMES[call.name] || call.name, arg: arg };
  };

  function esc(s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); }

  function diffHtml(preview) {
    return '<div class="tl-diff">' + String(preview || "").split("\n").slice(0, 60).map(function (l) {
      const k = l.charAt(0) === "+" ? "add" : l.charAt(0) === "-" ? "del" : "ctx";
      return '<div class="tl-d tl-d-' + k + '">' + esc(l) + "</div>";
    }).join("") + "</div>";
  }

  agent.renderTools = function (tools) {
    return (tools || []).filter(function (t) { return t.call.name !== "checklist"; }).map(function (t) {   /* the list itself is on screen */
      const l = agent.label(t.call);
      const cls = "tl tl-" + (t.status || "pending");
      let out = "";
      if (t.status === "running") out = '<div class="tl-out">⎿ <span class="tl-run-txt">Running…</span></div>';
      else if (t.status === "denied") out = '<div class="tl-out tl-out-err">⎿ Denied by user</div>';
      else if (t.status === "stopped") out = '<div class="tl-out tl-out-err">⎿ Interrupted</div>';
      else if (t.status === "done" || t.status === "error") {
        let body = esc(t.summary || (t.status === "error" ? "Error" : "Done"));
        if (t.preview && (t.call.name === "edit_file" || t.call.name === "write_file") && t.status === "done") body += diffHtml(t.preview);
        else if (t.show) {
          const lines = String(t.show).split("\n");
          const shown = lines.slice(0, 8).join("\n");
          body += '<pre class="tl-pre">' + esc(shown) + (lines.length > 8 ? "\n… +" + (lines.length - 8) + " lines" : "") + "</pre>";
        }
        if (t.image) body += '<img class="tl-shot" alt="Screenshot" src="' + esc(t.image) + '">';
        out = '<div class="tl-out' + (t.status === "error" ? " tl-out-err" : "") + '">⎿ ' + body + "</div>";
      }
      return '<div class="' + cls + '"><div class="tl-head"><span class="tl-dot">⏺</span> <b>' + esc(l.name) + "</b>(" + esc(l.arg) + ")</div>" + out + "</div>";
    }).join("");
  };

  /* ---------------- questions ---------------- */

  /* what the model sent, as js/jobs.js has them */
  function questionsOf(a) {
    const list = Array.isArray(a.questions) ? a.questions : a.question ? [a] : [];
    return list.slice(0, 4).map(function (x) {
      x = typeof x === "string" ? { question: x } : x || {};
      return { q: String(x.question || x.q || "").trim(), many: !!(x.pick_any || x.multiple || x.multiSelect), options: (Array.isArray(x.options) ? x.options : []).slice(0, 6).map(function (o) {
        return typeof o === "string" ? { text: o.trim(), note: "" } : { text: String(o && (o.label || o.text) || "").trim(), note: String(o && (o.note || o.description) || "").trim() };
      }).filter(function (o) { return o.text; }) };
    }).filter(function (x) { return x.q; });
  }
  agent._questionsOf = questionsOf;

  /* ---------------- approval prompt ---------------- */

  function isScreenRisk(r) { return r === "screen" || r === "computer"; }

  function ask(output, t, d, onKeyTarget) {
    return new Promise(function (resolve) {
      const one = isScreenRisk(d.risk);   /* screen control: a single yes covers the whole session */
      const box = document.createElement("div");
      box.className = "tl-ask";
      const always = {
        exec: "Yes, and don't ask again for commands this session",
        edit: "Yes, and don't ask again for edits this session",
        "edit-outside": "Yes, and allow edits outside the folder this session",
        "read-outside": "Yes, and allow reading outside the folder this session",
        "net-write": "Yes, and don't ask again for GitHub/Google changes this session",
        screen: "Yes, and don't ask again for screenshots this session",
        computer: "Yes, and don't ask again for mouse/keyboard this session"
      }[d.risk] || "Yes, and don't ask again this session";
      box.innerHTML =
        '<div class="tl-ask-title">' + esc(d.title || "Allow this?") + "</div>" +
        '<div class="tl-ask-detail">' + esc(d.detail || "") + "</div>" +
        (d.preview ? diffHtml(d.preview) : "") +
        '<div class="tl-ask-q">Do you want to proceed?</div>' +
        (one
          ? '<button type="button" class="tl-opt is-on" data-v="yes"><span>❯</span> 1. Yes, allow screen, mouse and keyboard for this session</button>' +
            '<button type="button" class="tl-opt" data-v="no"><span>❯</span> 2. No, and tell Lumina what to do differently <i>(esc)</i></button>'
          : '<button type="button" class="tl-opt is-on" data-v="yes"><span>❯</span> 1. Yes</button>' +
            '<button type="button" class="tl-opt" data-v="always"><span>❯</span> 2. ' + esc(always) + "</button>" +
            '<button type="button" class="tl-opt" data-v="no"><span>❯</span> 3. No, and tell Lumina what to do differently <i>(esc)</i></button>');
      output.appendChild(box);
      box.scrollIntoView({ block: "end" });
      const opts = Array.prototype.slice.call(box.querySelectorAll(".tl-opt"));
      let idx = 0;
      function pick(v) {
        document.removeEventListener("keydown", key, true);
        box.remove();
        resolve(v);
      }
      function hilite() { opts.forEach(function (o, i) { o.classList.toggle("is-on", i === idx); }); }
      function key(e) {
        const n = opts.length;
        if (/^[1-9]$/.test(e.key) && Number(e.key) <= n) { e.preventDefault(); e.stopPropagation(); pick(opts[Number(e.key) - 1].dataset.v); }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); idx = (idx + (e.key === "ArrowDown" ? 1 : n - 1)) % n; hilite(); }
        else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); pick(opts[idx].dataset.v); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); pick("no"); }
      }
      document.addEventListener("keydown", key, true);
      box.addEventListener("click", function (e) { const b = e.target.closest(".tl-opt"); if (b) pick(b.dataset.v); });
      t.cancelAsk = function () { pick("stop"); };
      if (onKeyTarget) onKeyTarget.blur();
      opts[0].focus();
    });
  }

  /* ---------------- context sent to the model ---------------- */

  async function buildMessages(sess, info) {
    /* skip the reply being written right now and failed requests */
    let list = sess.messages.filter(function (m) {
      return !m.streaming && (!m.error || m.raw || m.wire);
    });
    /* start at a real user prompt so a request never loses its question */
    const f = LM.context.fit(list, LM.code.modelId(), { tools: agent.TOOLS, cap: agent.MESSAGE_CAP, keepFull: KEEP_FULL_RESULTS });
    const from = f.sent.length ? list.indexOf(f.sent[0]) : 0;
    if (from > 0) {
      list = list.slice(from);
      while (list.length && (list[0].role !== "user" || list[0].toolResult)) list.shift();
    }
    const resultIdx = [];
    list.forEach(function (m, i) { if (m.toolResult) resultIdx.push(i); });
    const keepFull = resultIdx.slice(-KEEP_FULL_RESULTS);
    const lastImage = resultIdx.filter(function (i) { return list[i].image; }).pop();
    function shorten(c, i) {
      c = String(c || "");
      return keepFull.indexOf(i) < 0 && c.length > 1500 ? c.slice(0, 1500) + "\n… [older result shortened]" : c;
    }

    /* ordinary user turns go through attachments (files, pictures) */
    const plainIdx = [];
    list.forEach(function (m, i) { if (m.role === "user" && !m.toolResult) plainIdx.push(i); });
    const built = await LM.attach.buildMessages(plainIdx.map(function (i) { return list[i]; }), f.docTokens);
    const builtFor = {};
    plainIdx.forEach(function (i, k) { builtFor[i] = built[k]; });

    const out = [];
    list.forEach(function (m, i) {
      if (builtFor[i]) { out.push(builtFor[i]); return; }
      if (m.role === "assistant") {
        if (m.wire && m.wire.length) {
          out.push({ role: "assistant", content: agent.visible(m.raw || "") || "", tool_calls: m.wire });
        } else {
          out.push({ role: "assistant", content: m.raw || m.content || "(no reply)" });
        }
        return;
      }
      if (m.toolResult && m.results && m.results.length) {
        m.results.forEach(function (r) { out.push({ role: "tool", tool_call_id: r.id, content: shorten(r.content, i) || "(empty result)" }); });
      } else {
        out.push({ role: "user", content: shorten(m.content, i) });
      }
      if (i === lastImage && m.image) {
        out.push({ role: "user", content: [{ type: "text", text: "The screenshot from the last computer action:" }, { type: "image_url", image_url: { url: m.image } }] });
      }
    });
    const skill = LM.skillsUI ? LM.skillsUI.promptFor("code") : "";
    out.unshift({ role: "system", content: [systemPrompt(info), skill, LM.code && LM.code.talkPrompt ? LM.code.talkPrompt() : ""].filter(Boolean).join("\n\n") });
    return out;
  }

  function resultBlock(call, r) {
    return "<tool_result name=\"" + call.name + "\" ok=\"" + (r.ok ? "true" : "false") + "\">\n" + String(r.output || "") + "\n</tool_result>";
  }

  /* ---------------- the loop ----------------
     h: { sess, appendAssistant(msg), schedule(el,msg), renderInto(el,msg),
          save(sess), setController(c), stopped(), model(), settings(), onRequest(modelId),
          output, input, onStep() }                                      */
  agent.turn = async function (h) {
    try { return await runTurn(h); }
    finally { if (bridge && bridge.computerEnd) { try { await bridge.computerEnd(); } catch (e) { /* ignore */ } } }
  };

  async function runTurn(h) {
    const sess = h.sess;
    const info = await agent.refreshInfo();
    if (!info.cwd && remote) throw new Error(agent.infoError || "Couldn't reach Lumina's computer.");
    if (!info.cwd) throw Object.assign(new Error("no folder"), { noFolder: true });

    /* the checklist stays under the newest message while the turn runs, ticked
       by what really ran (js/jobs.js). One left open last time goes on. */
    const old = sess.messages.slice().reverse().find(function (m) { return m.plan; });
    const plan = LM.jobs.list(old && LM.jobs.left(old.plan).length ? old.plan : null);
    const on = { msg: null, el: null, answered: false };
    function showPlan(msg, el) {
      if (on.msg && on.msg !== msg) { delete on.msg.plan; delete on.msg.planLive; h.renderInto(on.el, on.msg); }
      on.msg = msg; on.el = el;
      msg.plan = plan.steps();
      msg.planLive = true;
      h.renderInto(el, msg);
    }
    try { await steps(h, sess, info, plan, on, showPlan); }
    finally {
      if (on.msg) {
        plan.end(on.answered);
        on.msg.plan = plan.steps();
        delete on.msg.planLive;
        h.renderInto(on.el, on.msg);
        h.save(sess);
      }
    }
  }

  async function steps(h, sess, info, plan, on, showPlan) {
    let nudges = 0;
    for (let step = 0; step < MAX_STEPS; step++) {
      const msg = { id: LM.ui.uid(), role: "assistant", content: "", raw: "", streaming: true, agent: true, tools: [] };
      sess.messages.push(msg);
      const el = h.appendAssistant(msg);
      if (on.msg) showPlan(msg, el);
      const ctl = new AbortController();
      h.setController(ctl);
      let cut = false;

      try {
        const messages = await buildMessages(sess, info);
        await LM.ai.stream({
          messages: messages,
          model: h.model(),
          thinking: h.settings().ai.thinking,
          temperature: 0.3,
          maxTokens: Math.max(LM.config.maxTokens || 4096, 8192),
          stream: true,
          agent: true,
          tools: LM.code && LM.code.talkPrompt && LM.code.talkPrompt() ? agent.TOOLS.filter(function (x) { return x.function.name !== "ask_user"; }) : agent.TOOLS,   /* out loud, it just asks */
          onToolCalls: function (list) { msg.native = list; },
          signal: ctl.signal,
          onDelta: function (t) {
            if (!msg.raw && msg.reasoning) msg.thinkMs = Date.now() - (msg.thinkStart || Date.now());
            msg.raw += t;
            msg.content = agent.visible(msg.raw);
            /* the model started inventing results: stop it and run the calls for real */
            if (agent.hallucinated(msg.raw)) { cut = true; ctl.abort(); }
            h.schedule(el, msg);
          },
          onReason: function (t) {
            if (!msg.reasoning) msg.thinkStart = Date.now();
            msg.reasoning = (msg.reasoning || "") + t;
            h.schedule(el, msg);
          }
        });
      } catch (err) {
        if (!(err.name === "AbortError" && cut)) { msg.streaming = false; throw Object.assign(err, { agentMsg: msg, agentEl: el }); }
      }
      if (LM.account) LM.account.noteMessage(h.model());
      if (h.onRequest) h.onRequest(h.model());
      msg.streaming = false;
      msg.raw = cutHallucinated(msg.raw);
      if (msg.reasoning && !msg.thinkMs) msg.thinkMs = Date.now() - (msg.thinkStart || Date.now());

      let calls = [];
      /* function calling: calls arrive with ids, outside the text */
      if (msg.native && msg.native.length) {
        msg.wire = msg.native.map(function (c) {
          return { id: c.id || "call_" + LM.ui.uid(), type: "function", function: { name: c.name, arguments: c.args || "{}" } };
        });
        calls = msg.wire.map(function (w) {
          const c = parseNative(w.function.name, w.function.arguments);
          c.id = w.id;
          return c;
        });
        delete msg.native;
      }
      /* the text format: models that write their calls in the reply */
      if (!calls.length) calls = agent.parse(msg.raw);
      /* some models put their tool calls in the reasoning stream */
      if (!calls.length && msg.reasoning) {
        const rc = agent.parse(cutHallucinated(msg.reasoning));
        if (rc.length) calls = rc;
      }
      /* The model planned an action ("I'll use write_file… let me do that now")
         but wrote no tool call, so nothing would happen. Don't show that as the
         answer: tell the model and run the step again (twice at most). */
      if (!calls.length && nudges < 2 && (!msg.content || agent.announcesAction(msg.content))) {
        nudges++;
        sess.messages.pop();
        if (el && el.remove) el.remove();
        const said = msg.content || msg.reasoning || "";
        if (said) sess.messages.push({ id: LM.ui.uid(), role: "assistant", agent: true, hidden: true, raw: said.slice(0, 2000), content: "" });
        sess.messages.push({
          id: LM.ui.uid(), role: "user", toolResult: true, nudge: true,
          content: "Your last reply called no tool, so nothing was done on the computer. Do the task now by calling the tools " +
            "(for example write_file with path and content). Don't describe what you will do. If the task really is finished, reply with a short summary instead."
        });
        step--;
        continue;
      }
      /* last resort: a model that answered only in its reasoning stream */
      if (!calls.length && !msg.content && msg.reasoning) {
        const v = agent.visible(cutHallucinated(msg.reasoning));
        if (v) { msg.raw = v; msg.content = v; }
      }
      if (!calls.length) {
        if (!msg.content) msg.error = { title: "Empty response", detail: "The model returned nothing. Try again." };
        else if (agent.announcesAction(msg.content)) msg.error = { title: "No action taken", detail: "The model described a step but never called a tool, so nothing changed on your computer. Try again or pick another model." };
        on.answered = !msg.error;
        h.renderInto(el, msg);
        h.save(sess);
        return;
      }

      const results = [];
      const native = [];
      /* every call gets a result: with function calling the API refuses a
         history where one is missing */
      function addResult(call, r) {
        results.push(resultBlock(call, r));
        if (call.id) {
          let out = String(r.output || "");
          if (out.length > STORE_RESULT_CHARS) out = out.slice(0, STORE_RESULT_CHARS) + "\n… [cut]";
          native.push({ id: call.id, name: call.name, content: (r.ok ? "" : "Error: ") + out });
        }
      }
      let image = null;
      let halted = null;
      for (const call of calls) {
        const t = { call: call, status: "pending" };
        msg.tools.push(t);
        h.renderInto(el, msg);
        if (halted) { t.status = "stopped"; addResult(call, { ok: false, output: "Not run: the user stopped the task." }); continue; }
        if (call.name === "_invalid") {
          t.status = "error"; t.summary = call.error;
          addResult(call, { ok: false, output: call.error + " Call the tool again with valid JSON arguments." });
          continue;
        }
        if (call.name === "checklist") {
          const back = plan.set(call.args.steps);
          t.status = "done";
          if (plan.steps()) showPlan(msg, el);
          addResult(call, { ok: back.indexOf("Error:") !== 0, output: back.replace(/^Error: /, "") });
          continue;
        }
        if (call.name === "ask_user") {
          const list = questionsOf(call.args);
          if (!list.length) { t.status = "error"; t.summary = "No question"; addResult(call, { ok: false, output: "Give at least one question with its options." }); continue; }
          if (bridge.computerEnd) { try { await bridge.computerEnd(); } catch (e) { /* ignore */ } }   /* bring Lumina back so the questions are visible */
          const box = LM.jobsUI.prompt(h.output, list);
          h.setController({ abort: box.cancel });
          const said = await box.promise;
          if (said === undefined) { t.status = "stopped"; halted = "stop"; addResult(call, { ok: false, output: "Not answered: the user stopped the task." }); continue; }
          t.status = "done";
          t.summary = said === null ? "Skipped" : "Answered";
          if (said) t.show = said;
          addResult(call, { ok: true, output: said === null ? "The user skipped the questions. Use your best judgement and don't ask again." : "The user answered:\n" + said });
          h.renderInto(el, msg);
          continue;
        }
        let d;
        try { d = await bridge.describe(call); } catch (e) { d = { risk: "unknown" }; }
        t.preview = d.preview || "";
        let pol = agent.policyFor(d.risk);
        /* a plugin's tool rule (js/plugins.js) can only tighten: block, or ask even when allowed */
        const rule = LM.plugins && LM.plugins.check ? LM.plugins.check(call, d) : null;
        if (rule && rule.action === "block") {
          t.status = "denied";
          t.summary = "Blocked by the " + rule.plugin + " plugin";
          addResult(call, { ok: false, output: "Blocked by the user's \"" + rule.plugin + "\" plugin" + (rule.reason ? ": " + rule.reason : ".") + " Don't retry it or work around it. Tell the user, and carry on a different way or stop." });
          continue;
        }
        if (rule && rule.action === "ask" && pol !== "block") {
          pol = "ask";
          d = Object.assign({}, d, { title: (d.title || "Allow this?") + " · " + rule.plugin + " plugin asks first", detail: (rule.reason ? rule.reason + "\n" : "") + (d.detail || "") });
        }
        if (pol === "block") {
          const rk = RISKS.filter(function (r) { return r.id === d.risk; })[0];
          t.status = "denied";
          t.summary = "Blocked in your permission settings";
          addResult(call, { ok: false, output: "Blocked: the user turned off \"" + (rk ? rk.label : d.risk) + "\" in Lumina's permission settings. Don't retry it. Tell the user it is off, and carry on a different way or stop." });
          continue;
        }
        if (pol === "ask") {
          if (bridge.computerEnd) { try { await bridge.computerEnd(); } catch (e) { /* ignore */ } }   /* bring Lumina back so the question is visible */
          h.setController({ abort: function () { if (t.cancelAsk) t.cancelAsk(); } });
          const v = await ask(h.output, t, d, h.input);
          /* a plugin rule asks every time: "always" doesn't switch it off */
          if ((v === "always" && !(rule && rule.action === "ask")) || (v === "yes" && isScreenRisk(d.risk))) agent.granted[d.risk] = true;
          /* seeing the screen and using mouse/keyboard are one thing to the user: ask once */
          if ((v === "always" || v === "yes") && isScreenRisk(d.risk)) { agent.granted.screen = true; agent.granted.computer = true; }
          if (v === "no" || v === "stop") {
            t.status = v === "no" ? "denied" : "stopped";
            halted = v;
            addResult(call, { ok: false, output: "The user denied this tool call. Stop and wait for the user's instructions." });
            continue;
          }
        }
        if (h.stopped()) { t.status = "stopped"; halted = "stop"; addResult(call, { ok: false, output: "Not run: the user stopped the task." }); continue; }
        t.status = "running";
        h.renderInto(el, msg);
        /* screen control: glow on, Lumina steps aside so screenshots show the desktop */
        if (call.name === "computer" && bridge.computerBegin) { try { await bridge.computerBegin(); } catch (e) { /* cosmetic */ } }
        const id = LM.ui.uid();
        t.runId = id;
        h.setController({ abort: function () { bridge.cancel(id); } });
        let r;
        try { r = await bridge.run(id, call); } catch (e) { r = { ok: false, output: "Error: " + (e && e.message || e) }; }
        plan.ran(!!r.ok);
        t.status = r.ok ? "done" : "error";
        t.summary = r.summary || (r.ok ? "Done" : String(r.output || "").split("\n")[0].slice(0, 200));
        if (call.name === "bash" || call.name === "grep" || call.name === "glob" || (!r.ok && call.name !== "edit_file")) t.show = r.output;
        if (call.name === "edit_file" && !r.ok) t.show = r.output;
        if (r.image) { image = r.image; t.image = r.image; }
        addResult(call, r);
        h.renderInto(el, msg);
        if (h.stopped()) { halted = "stop"; }
      }

      let content = results.join("\n\n");
      if (content.length > STORE_RESULT_CHARS * 3) content = content.slice(0, STORE_RESULT_CHARS * 3) + "\n… [cut]";
      const resMsg = { id: LM.ui.uid(), role: "user", toolResult: true, content: content };
      if (native.length) resMsg.results = native;
      if (image) resMsg.image = image;
      sess.messages.push(resMsg);
      /* screenshots stay out of saved sessions (too big for storage) */
      msg.tools.forEach(function (t) { if (t.image) t.imageShown = true; });
      h.renderInto(el, msg);
      h.save(sess);

      if (halted === "no") { msg.denied = true; h.renderInto(el, msg); return; }
      if (halted === "stop" || h.stopped()) { msg.stopped = true; h.renderInto(el, msg); return; }
    }
    const note = { id: LM.ui.uid(), role: "assistant", content: "Paused after " + MAX_STEPS + " steps. Say “continue” to keep going.", agent: true, tools: [] };
    sess.messages.push(note);
    const at = h.appendAssistant(note);
    if (on.msg) showPlan(note, at);
    h.save(sess);
  }

  /* screenshots are kept in memory only */
  agent.stripForStorage = function (messages) {
    return messages.map(function (m) {
      if (!m.image && !(m.tools && m.tools.some(function (t) { return t.image; }))) return m;
      const c = Object.assign({}, m);
      delete c.image;
      if (c.tools) c.tools = c.tools.map(function (t) { const x = Object.assign({}, t); delete x.image; delete x.cancelAsk; return x; });
      return c;
    });
  };

  agent.bridge = bridge;
  agent.KEEP_FULL_RESULTS = KEEP_FULL_RESULTS;
  agent.MESSAGE_CAP = 400;     /* history messages sent per request, if they fit the model */
  LM.agent = agent;
})();
