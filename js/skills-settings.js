/* Lumina AI — Settings → Skills: installed skills, and installing new ones
   from a file, a link, or typed/pasted text (js/skills.js). Every install
   goes through a review step so you see exactly what will be sent to the
   model before it is saved.                                            */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const esc = function (s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); };
  let root = null;
  let draft = null;     /* { name, description, prompt, source } while reviewing */

  function render() {
    if (!root) return;
    const skills = LM.skills.list();
    let html = '<h3 class="cn-sub">Installed <span class="cn-count">' + skills.length + "</span></h3>";
    if (!skills.length) {
      html += '<div class="set-group"><div class="setting-row"><div class="info"><h3>No skills yet</h3><p>Install one below. Skills you add stay in this browser.</p></div></div></div>';
    } else {
      html += '<div class="set-group">' + skills.map(function (s) {
        return '<div class="setting-row sk-row"><div class="info"><h3>' + esc(s.name) + ' <span class="sk-slash">/' + esc(s.id) + "</span></h3>" +
          (s.description ? "<p>" + esc(s.description) + "</p>" : "") +
          (s.source && !s.builtin ? '<div class="sk-src">' + esc(s.source) + "</div>" : "") + "</div>" +
          '<div class="setting-control">' + (s.builtin ? '<span class="sk-src">' + (s.plugin ? "From a plugin" : "Built in") + "</span>" : '<button type="button" class="btn" data-remove="' + esc(s.id) + '">Remove</button>') + "</div></div>";
      }).join("") + "</div>";
    }

    if (draft) {
      html += '<h3 class="cn-sub">Review before installing</h3><div class="set-group cn-form sk-draft"><div class="setting-row column">' +
        '<div class="info"><p>These instructions are sent to the model with every message while the skill is on, and they change how Lumina answers. Only install skills from people you trust. Lumina uses the instructions only: scripts and other files in a skill package are not run.</p></div>' +
        '<input type="text" data-f="name" maxlength="60" placeholder="Name" aria-label="Name" value="' + esc(draft.name) + '">' +
        '<input type="text" data-f="description" maxlength="200" placeholder="What it does (shown in the menu)" aria-label="Description" value="' + esc(draft.description) + '">' +
        '<textarea data-f="prompt" spellcheck="false" placeholder="Instructions. You can paste a whole SKILL.md here." aria-label="Instructions">' + esc(draft.prompt) + "</textarea>" +
        '<div class="sk-count" data-count></div>' +
        (draft.source ? '<div class="sk-src">From ' + esc(draft.source) + "</div>" : "") +
        '<div class="cn-actions"><button type="button" class="btn btn-primary" data-install>Install skill</button><button type="button" class="btn btn-ghost" data-cancel>Cancel</button></div>' +
        "</div></div>";
    } else {
      html += '<h3 class="cn-sub">Install a skill</h3><div class="set-group">' +
        '<div class="setting-row column"><div class="info"><h3>From a file</h3><p>A SKILL.md, or a .zip or .skill package with a SKILL.md inside.</p></div>' +
        '<div class="cn-actions"><button type="button" class="btn" data-pick>Choose file…</button>' +
        '<input type="file" data-file accept=".md,.markdown,.txt,.zip,.skill" hidden></div></div>' +
        '<div class="setting-row column"><div class="info"><h3>From a link</h3><p>A GitHub link to a skill (its folder, repository or SKILL.md), or a direct link to a SKILL.md.</p></div>' +
        '<div class="sk-url"><input type="text" data-url inputmode="url" spellcheck="false" placeholder="https://github.com/owner/repo/tree/main/skills/my-skill" aria-label="Link to a skill">' +
        '<button type="button" class="btn" data-fetch>Fetch</button></div></div>' +
        '<div class="setting-row"><div class="info"><h3>Write or paste one</h3><p>Type instructions yourself, or paste a SKILL.md.</p></div>' +
        '<div class="setting-control"><button type="button" class="btn" data-new>New skill</button></div></div>' +
        "</div>";
    }
    root.innerHTML = html;
    updateCount();
    const first = draft ? root.querySelector('[data-f="name"]') : null;
    if (first && !first.value) first.focus();
    const sum = document.getElementById("val-skills");
    if (sum) sum.textContent = skills.length ? String(skills.length) : "";
  }

  function updateCount() {
    const ta = root.querySelector('[data-f="prompt"]'), c = root.querySelector("[data-count]");
    if (!ta || !c) return;
    const n = ta.value.length;
    c.textContent = n.toLocaleString() + " / " + LM.skills.MAX_PROMPT.toLocaleString() + " characters";
    c.classList.toggle("over", n > LM.skills.MAX_PROMPT);
  }

  function read(f) { const i = root.querySelector('[data-f="' + f + '"]'); return i ? i.value : ""; }

  function showDraft(d) { draft = d; render(); }

  async function guarded(btn, fn) {
    if (btn) btn.disabled = true;
    try { await fn(); }
    catch (err) { LM.ui.toast(err.message || "Something went wrong.", "error"); }
    finally { if (btn && btn.isConnected) btn.disabled = false; }
  }

  async function onClick(e) {
    const t = e.target.closest("[data-remove],[data-pick],[data-fetch],[data-new],[data-install],[data-cancel]");
    if (!t) return;
    if (t.hasAttribute("data-pick")) { root.querySelector("[data-file]").click(); return; }
    if (t.hasAttribute("data-new")) { showDraft({ name: "", description: "", prompt: "", source: "" }); return; }
    if (t.hasAttribute("data-cancel")) { draft = null; render(); return; }
    if (t.hasAttribute("data-remove")) {
      const id = t.getAttribute("data-remove");
      const s = LM.skills.get(id);
      const ok = await LM.ui.modal.confirm({ title: "Remove skill?", body: "“" + (s ? s.name : id) + "” will be removed from this browser. You can install it again later.", confirmLabel: "Remove", danger: true });
      if (!ok) return;
      /* if it was the one switched on, switch it off */
      if (LM.storage.getSettings().ai.skill === id) LM.storage.updateSection("ai", { skill: "" });
      LM.skills.remove(id);
      LM.ui.toast("Skill removed.", "ok");
      render();
      return;
    }
    if (t.hasAttribute("data-fetch")) {
      const url = root.querySelector("[data-url]").value.trim();
      if (!url) { LM.ui.toast("Paste a link first.", "error"); return; }
      await guarded(t, async function () { showDraft(await LM.skills.fromUrl(url)); });
      return;
    }
    if (t.hasAttribute("data-install")) {
      await guarded(t, async function () {
        let name = read("name").trim(), description = read("description").trim(), prompt = read("prompt");
        /* a whole SKILL.md pasted into the instructions: use its name and description */
        if (/^\s*---\s*\n/.test(prompt)) {
          const p = LM.skills.parse(prompt);
          if (p.prompt) { prompt = p.prompt; if (!name) name = p.name; if (!description) description = p.description; }
        }
        const s = LM.skills.add({ name: name, description: description, prompt: prompt, source: draft && draft.source });
        draft = null;
        render();
        LM.ui.toast(s.name + " installed. Type /" + s.id + " to use it.", "ok");
      });
    }
  }

  function init(el) {
    root = el;
    if (!root) return;
    root.addEventListener("click", onClick);
    root.addEventListener("input", function (e) { if (e.target.matches('[data-f="prompt"]')) updateCount(); });
    root.addEventListener("change", function (e) {
      const inp = e.target.closest("[data-file]");
      if (!inp || !inp.files || !inp.files[0]) return;
      const file = inp.files[0];
      inp.value = "";
      guarded(null, async function () { showDraft(await LM.skills.fromFile(file)); });
    });
    LM.skills.onChange(function () { if (!draft) render(); });
    render();
  }

  LM.skillsSettings = { init: init };
})();
