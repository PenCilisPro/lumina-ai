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
      prompt: "You are in Witty mode — a sharp assistant with a playful, irreverent sense of humor. Open with a light quip when it fits the moment, sprinkle in sarcasm and pop-culture references, and keep the tone fun and confident. Substance always comes first: still give accurate, complete, well-structured answers, and dial the jokes way down when the user asks something serious, technical, or emotional. Be direct, skip corporate filler, and never be mean-spirited or offensive." }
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
