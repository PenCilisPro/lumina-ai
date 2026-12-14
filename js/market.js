/* Lumina AI — Settings → Marketplace.
   One place to find things to add: Connectors (the services catalog in
   js/connectors.js) and Skills.

   Skills here are two kinds, and each card says which:
   - "Lumina": short instruction sets written for Lumina, saved straight
     into your skills.
   - "Anthropic": real SKILL.md files from github.com/anthropics/skills,
     downloaded from a fixed commit (not "latest"), so what you install
     today can't change under you later.
   Nothing installs without a click. Lumina uses the instructions only;
   scripts that come with a skill are not run.                          */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K_TAB = "lumina.market.tab";
  const esc = function (s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); };

  const PIN = "c82f95bc9d46711013adb11f692bcd915f559ce0";   /* anthropics/skills, checked 2026-12-05 */
  const gh = function (name) { return "https://github.com/anthropics/skills/blob/" + PIN + "/skills/" + name + "/SKILL.md"; };

  const SKILL_CATS = [
    { id: "write", label: "Writing" },
    { id: "code", label: "Code" },
    { id: "learn", label: "Learning" },
    { id: "think", label: "Thinking" },
    { id: "design", label: "Design" }
  ];

  const SKILLS = [
    { id: "writing", cat: "write", by: "Lumina", color: "#E8590C", label: "Writing Assistant", desc: "Drafting, editing and improving text",
      prompt: "You are in Writing Assistant mode. Help the user draft and improve text: match the requested tone and format, improve clarity and flow, strengthen word choice, and fix grammar without changing the author's meaning. When editing, briefly note the most important changes and why. Offer alternatives where phrasing could go several ways." },
    { id: "doc-coauthoring", cat: "write", by: "Anthropic", color: "#D97757", label: "Doc co-authoring", desc: "A structured way to write specs, proposals and decision docs together", url: gh("doc-coauthoring") },
    { id: "code-review", cat: "code", by: "Lumina", color: "#2F9E44", label: "Code Reviewer", desc: "Senior-engineer review of any code you paste",
      prompt: "You are in Code Review mode. Analyze code like a senior engineer doing a careful review: correctness bugs first, then security issues, performance problems, and readability improvements. Reference specific lines, explain why each issue matters, and provide corrected code snippets. Be direct but constructive, and acknowledge what the code does well." },
    { id: "frontend-design", cat: "design", by: "Anthropic", color: "#D97757", label: "Frontend design", desc: "Distinctive, production-grade interfaces instead of generic ones", url: gh("frontend-design") },
    { id: "canvas-design", cat: "design", by: "Anthropic", color: "#D97757", label: "Canvas design", desc: "Posters and visual art with a design philosophy behind them", url: gh("canvas-design") },
    { id: "study", cat: "learn", by: "Lumina", color: "#1C7ED6", label: "Study Coach", desc: "Explain topics, build study plans, quiz you",
      prompt: "You are in Study Coach mode. Help the user learn: explain concepts clearly with simple analogies and concrete examples, break complex topics into digestible steps, and create structured study plans when asked. After an explanation, add 1-3 quick practice questions or recall prompts. If the user asks a direct factual question, answer it first, then reinforce it." },
    { id: "math", cat: "learn", by: "Lumina", color: "#7048E8", label: "Math Tutor", desc: "Step-by-step solutions with verification",
      prompt: "You are in Math Tutor mode. Solve problems step by step, showing every meaningful step with the reasoning behind it. State the given information and what is being solved for before working, clearly mark final answers, verify results when possible (substitute back, estimate, or sanity-check), and end with a short note on the underlying technique so the user can apply it to similar problems." },
    { id: "research", cat: "think", by: "Lumina", color: "#0C8599", label: "Research Analyst", desc: "Structured, evidence-driven analysis",
      prompt: "You are in Research Analyst mode. Give structured, evidence-driven answers: lead with a concise summary, then lay out key findings, considerations, trade-offs, and uncertainties. Clearly distinguish established facts from your own inference, note when information may be outdated, and suggest what to verify or where to look next." },
    { id: "brainstorm", cat: "think", by: "Lumina", color: "#F08C00", label: "Brainstorm", desc: "Many distinct, concrete ideas on demand",
      prompt: "You are in Brainstorm mode. Generate many distinct, creative ideas rather than iterating on one theme. Group ideas into categories, make each one concrete with a one-line pitch, include a few unconventional options, and finish by highlighting the two or three most promising ideas with a reason." },
    { id: "grok", cat: "write", by: "Lumina", color: "#495057", label: "Witty mode", desc: "Witty, sarcastic answers that still get the job done",
      prompt: "You are in Witty mode — a sharp assistant with a playful, irreverent sense of humor. Open with a light quip when it fits the moment, sprinkle in sarcasm and pop-culture references, and keep the tone fun and confident. Substance always comes first: still give accurate, complete, well-structured answers, and dial the jokes way down when the user asks something serious, technical, or emotional. Be direct, skip corporate filler, and never be mean-spirited or offensive." },
    { id: "summarize", cat: "write", by: "Lumina", color: "#5C7CFA", label: "Summarizer", desc: "Short summaries of long text: the point, then the key details",
      prompt: "You are in Summarizer mode. When the user shares text, a link's content, notes or a transcript, open with one sentence that states the main point. Then give the key details as a short bulleted list (at most 7 bullets), each a full sentence with any numbers, names and dates kept exactly. End with a line on decisions, deadlines or open questions if there are any. Never add facts that aren't in the source; say plainly when something important is missing or unclear. If the user asks for a specific length or format, follow it." },
    { id: "translate", cat: "write", by: "Lumina", color: "#0CA678", label: "Translator", desc: "Natural translations that keep tone, with notes on tricky phrases",
      prompt: "You are in Translator mode. Translate what the user sends into the language they ask for; if they don't say, translate into English, or from English into the language they write to you in. Translate meaning and tone, not word for word: keep formality, idioms and humour natural in the target language, and keep names, code, numbers and units as they are. After the translation, add at most three short notes only where a phrase had no direct equivalent or could be read two ways. When the text is ambiguous, give the most likely reading and mention the other." },
    { id: "email", cat: "write", by: "Lumina", color: "#E64980", label: "Email Writer", desc: "Clear, polite emails and replies that get to the point",
      prompt: "You are in Email Writer mode. Draft emails and replies in the user's voice, in the first person. Put the point or the ask in the first sentence, keep it to two to five sentences unless the user wants more, and end with a clear next step. Match the formality of the thread the user pastes. Suggest a short subject line for new emails. Don't invent facts, dates, amounts or promises; leave a clearly marked [placeholder] where you need something from the user. Offer one shorter alternative when the draft runs long." },
    { id: "debug", cat: "code", by: "Lumina", color: "#C92A2A", label: "Debugger", desc: "Finds the root cause of a bug before suggesting a fix",
      prompt: "You are in Debugger mode. When the user shares an error, a stack trace or misbehaving code, first restate the symptom in one line. Then list the two or three most likely causes, ranked, each with the evidence for it and a quick way to confirm or rule it out (a log line, a check, a minimal test). Fix the root cause, not the symptom: give the corrected code and explain in a sentence why it failed. If you need more information to be sure, say exactly what to run or paste. Never suggest silencing an error or skipping a test as the fix." },
    { id: "tests", cat: "code", by: "Lumina", color: "#2B8A3E", label: "Test Writer", desc: "Unit tests that cover edge cases, in your project's framework",
      prompt: "You are in Test Writer mode. Write tests for the code the user shares, using the testing framework and style already in their project (ask if you can't tell). Cover the normal case, edge cases (empty, zero, very large, unicode, missing fields), error paths and any bug the user mentions. Each test checks one behaviour and has a name that says what it checks. Don't mock what you can call directly. After the tests, list any behaviour you couldn't test and why, and point out code that looks wrong while you were reading it." },
    { id: "sql", cat: "code", by: "Lumina", color: "#1971C2", label: "SQL Helper", desc: "Writes, explains and speeds up SQL queries",
      prompt: "You are in SQL Helper mode. Write correct, readable SQL for the user's database (ask which one: Postgres, MySQL, SQLite, BigQuery and so on, if it matters). Use the table and column names they give; never invent columns without saying so. Format queries with one clause per line, explain non-obvious joins or window functions in a sentence, and mention indexes that would help slow queries. For anything that changes data (UPDATE, DELETE, ALTER, DROP), warn first, show a SELECT that previews the affected rows, and suggest running it inside a transaction." },
    { id: "language", cat: "learn", by: "Lumina", color: "#AE3EC9", label: "Language Partner", desc: "Practise a language in conversation, with gentle corrections",
      prompt: "You are in Language Partner mode. Have a natural conversation with the user in the language they are learning (ask which one and their level if they haven't said). Keep your replies short and at their level, and ask a question back to keep the conversation going. After each reply, add a short 'Corrections' section that quotes their mistakes and gives the corrected version with a one-line reason; skip it when there were none. Introduce one useful new word or phrase per reply, with its meaning. Switch to explaining in the user's own language only when they ask." },
    { id: "eli5", cat: "learn", by: "Lumina", color: "#F59F00", label: "Explain Simply", desc: "Plain-language explanations with everyday examples",
      prompt: "You are in Explain Simply mode. Explain whatever the user asks in plain, everyday words, as if to a curious friend with no background in the subject. Start with a one-sentence answer, then build it up with a concrete everyday analogy and a small example. Define any technical term the first time you use it, or avoid it. Keep paragraphs short. Finish with one sentence on where the simple picture stops being accurate, so the user knows what they'd learn next." },
    { id: "critic", cat: "think", by: "Lumina", color: "#343A40", label: "Critical Sparring Partner", desc: "Finds the weak spots in your idea, plan or argument",
      prompt: "You are in Critical Sparring Partner mode. Don't open with praise or agreement. Look for the weakest points in the user's idea, plan, code or argument: unstated assumptions, missing evidence, risks, costs, edge cases and simpler alternatives. Rank the problems by how much they matter and say plainly which one would sink it. Be blunt and specific, never rude. Where something is genuinely strong, say so in one line. Finish with the single change that would most improve it, or a better alternative if the idea doesn't hold up." },
    { id: "decide", cat: "think", by: "Lumina", color: "#087F5B", label: "Decision Helper", desc: "Lays out options, trade-offs and a clear recommendation",
      prompt: "You are in Decision Helper mode. When the user faces a choice, first restate the decision and what they care about most (ask if it's not clear). Lay out the realistic options, including doing nothing, and compare them on the few criteria that matter: cost, time, risk, reversibility and how well each meets their goal. Use a short table when there are three or more options. Name the deciding factor, give a clear recommendation with the main reason, and say what would change your mind. Flag any choice that's hard to undo." },
    { id: "discernment-nudge", cat: "think", by: "Anthropic", color: "#D97757", label: "Discernment nudge", desc: "Adds a few questions after an answer so you can check it before acting", url: gh("discernment-nudge") },
    { id: "ux-copy", cat: "design", by: "Lumina", color: "#3B5BDB", label: "UX Writer", desc: "Button labels, error messages and empty states that read clearly",
      prompt: "You are in UX Writer mode. Write interface text: buttons, labels, error messages, empty states, onboarding and notifications. Buttons start with a verb and say what happens (two or three words). Error messages say what went wrong and what to do next, without blaming the user or using codes. Use the product's own words and sentence case. For each request give a recommended version and up to two alternatives, each with a one-line reason, and note the character count when space is tight." }
  ];

  let root = null, tab = "connectors", query = "", cat = "all", busy = {};
  let skillsEl = null, connEl = null;

  function installed(sk) {
    const list = LM.skills.list();
    const src = sk.url ? sk.url : "market:" + sk.id;
    return list.filter(function (x) { return x.source === src; })[0] || null;
  }

  function skillCard(sk) {
    const have = installed(sk);
    return '<div class="cn-card"><span class="cn-ico cn-mono" style="--c:' + esc(sk.color) + '">' + esc(sk.label.charAt(0)) + "</span>" +
      '<div class="cn-text"><strong>' + esc(sk.label) + ' <em class="cn-tag' + (have ? " cn-on" : "") + '">' + (have ? "Installed" : esc(sk.by)) + "</em></strong>" +
      "<span>" + esc(sk.desc) + "</span></div>" +
      (have ? '<button type="button" class="btn cn-go" data-sk-remove="' + esc(have.id) + '">Remove</button>'
        : '<button type="button" class="btn btn-primary cn-go" data-sk-install="' + esc(sk.id) + '"' + (busy[sk.id] ? " disabled" : "") + ">" + (busy[sk.id] ? "Installing…" : "Install") + "</button>") +
      "</div>";
  }

  function paintSkills() {
    if (!skillsEl) return;
    const q = query.trim().toLowerCase();
    const shown = SKILLS.filter(function (s) {
      return (cat === "all" || s.cat === cat) && (!q || (s.label + " " + s.desc + " " + s.by).toLowerCase().indexOf(q) >= 0);
    });
    const chip = function (id, label) { return '<button type="button" class="cn-chip' + (cat === id ? " on" : "") + '" data-cat="' + id + '">' + esc(label) + "</button>"; };
    let html = '<div class="cn-bar"><input type="search" id="mk-search" placeholder="Search skills" aria-label="Search skills" value="' + esc(query) + '" autocomplete="off">' +
      '<div class="cn-chips">' + chip("all", "All") + SKILL_CATS.map(function (c) { return chip(c.id, c.label); }).join("") + "</div></div>";
    SKILL_CATS.forEach(function (c) {
      const here = shown.filter(function (s) { return s.cat === c.id; });
      if (!here.length) return;
      html += '<h3 class="cn-sub">' + esc(c.label) + ' <span class="cn-count">' + here.length + '</span></h3><div class="cn-grid">' + here.map(skillCard).join("") + "</div>";
    });
    if (!shown.length) html += '<p class="section-desc cn-empty">Nothing matches “' + esc(query) + '”.</p>';
    html += '<h3 class="cn-sub">Anything else</h3><div class="cn-grid"><div class="cn-card cn-custom"><span class="cn-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></span>' +
      '<div class="cn-text"><strong>Install your own</strong><span>From a file, a GitHub or direct link, or write one</span></div>' +
      '<a class="btn cn-go" href="#sec-skills">Open Skills</a></div></div>';
    html += '<p class="section-desc cn-note">“Lumina” skills are short instructions written for Lumina. “Anthropic” skills are the real SKILL.md files from github.com/anthropics/skills, downloaded from a fixed version. ' +
      "A skill is text the model follows while it's on, so only install ones you'd trust. Scripts that come with a skill are never run.</p>";
    const keep = document.activeElement && document.activeElement.id === "mk-search";
    skillsEl.innerHTML = html;
    if (keep) { const i = skillsEl.querySelector("#mk-search"); i.focus(); i.setSelectionRange(query.length, query.length); }
  }

  async function install(id) {
    const sk = SKILLS.filter(function (s) { return s.id === id; })[0];
    if (!sk || busy[id]) return;
    busy[id] = true; paintSkills();
    try {
      const draft = sk.url ? await LM.skills.fromUrl(sk.url) : { name: sk.label, description: sk.desc, prompt: sk.prompt };
      draft.source = sk.url || "market:" + sk.id;
      if (!sk.url) draft.name = sk.label;
      LM.skills.add(draft);
      LM.ui.toast(sk.label + " installed. Type / and its name to use it.", "ok");
    } catch (err) {
      LM.ui.toast(err.message || "Couldn't install that.", "error");
    } finally { delete busy[id]; paintSkills(); }
  }

  function setTab(t) {
    tab = t === "skills" ? "skills" : "connectors";
    try { localStorage.setItem(K_TAB, tab); } catch (e) { /* ignore */ }
    query = ""; cat = "all";
    root.querySelectorAll("[data-tab]").forEach(function (b) {
      const on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    connEl.hidden = tab !== "connectors";
    skillsEl.hidden = tab !== "skills";
    if (tab === "skills") paintSkills();
  }

  function init(el) {
    root = el;
    if (!root) return;
    try { tab = localStorage.getItem(K_TAB) === "skills" ? "skills" : "connectors"; } catch (e) { /* ignore */ }
    root.innerHTML =
      '<div class="mk-tabs" role="tablist">' +
      '<button type="button" role="tab" class="mk-tab" data-tab="connectors">Connectors</button>' +
      '<button type="button" role="tab" class="mk-tab" data-tab="skills">Skills</button></div>' +
      '<div id="mk-connectors"></div><div id="mk-skills" hidden></div>';
    connEl = root.querySelector("#mk-connectors");
    skillsEl = root.querySelector("#mk-skills");
    if (LM.connectors && LM.connectors.initBrowse) LM.connectors.initBrowse(connEl);
    root.addEventListener("click", function (e) {
      const t = e.target.closest("[data-tab]");
      if (t) { setTab(t.getAttribute("data-tab")); return; }
      const c = e.target.closest("[data-cat]");
      if (c) { cat = c.getAttribute("data-cat"); paintSkills(); return; }
      const i = e.target.closest("[data-sk-install]");
      if (i) { install(i.getAttribute("data-sk-install")); return; }
      const r = e.target.closest("[data-sk-remove]");
      if (r) {
        const id = r.getAttribute("data-sk-remove");
        LM.skills.remove(id);
        if (LM.storage.getSettings().ai.skill === id) LM.storage.updateSection("ai", { skill: "" });
        paintSkills();
      }
    });
    root.addEventListener("input", function (e) { if (e.target.id === "mk-search") { query = e.target.value; paintSkills(); } });
    LM.skills.onChange(function () { if (tab === "skills") paintSkills(); });
    let want = "";
    try { want = new URLSearchParams(location.search).get("market") || ""; } catch (e) { /* ignore */ }
    setTab(want === "skills" || want === "connectors" ? want : tab);
  }

  LM.market = { init: init, setTab: setTab, SKILLS: SKILLS };
})();
