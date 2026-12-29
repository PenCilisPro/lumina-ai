/* Lumina AI — skills in Lumina Code and Lumina Bot.
   One skill per space can be on. It is chosen from the "+" menu (a
   "Skills" row opens a list), by typing "/" and its name, and shows as a
   chip that turns it off. The choice is kept in settings[section].skill
   (section: "code" or "bot"); Chat keeps its own in settings.ai.skill.
   The space adds LM.skillsUI.promptFor(section) to its system prompt.   */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const LAYERS = '<svg class="icon"><use href="#i-layers"/></svg>';
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  function keyOf(section) {
    const s = LM.storage.getSettings()[section];
    return (s && s.skill) || "";
  }
  /* skills a space offers on top of the installed ones: Lumina Bot has the
     iPhone app's seven, taken from the marketplace (js/market.js) */
  const EXTRA = { bot: ["writing", "study", "research", "brainstorm", "math", "code-review", "grok"] };
  function extras(section) {
    return (EXTRA[section] || []).map(function (id) { return LM.market && LM.market.SKILLS.find(function (s) { return s.id === id; }); })
      .filter(function (s) { return s && s.prompt; })
      .map(function (s) { return { id: s.id, name: s.label, description: s.desc, prompt: s.prompt, builtin: true }; });
  }
  function find(section, id) { return (LM.skills && LM.skills.get(id)) || extras(section).find(function (s) { return s.id === id; }) || null; }
  function all(section) {
    const mine = LM.skills ? LM.skills.list() : [];
    return extras(section).filter(function (s) { return !mine.some(function (m) { return m.id === s.id; }); }).concat(mine);
  }
  /* the skill that is on in a space, or null (a removed skill counts as none) */
  function activeOf(section) { return find(section, keyOf(section)); }
  function promptFor(section) {
    const s = activeOf(section);
    return s ? LM.skills.promptFor(s) : "";
  }

  /* o: { section, mount (the "+" wrapper), input, chip, busy(), onChange(skill),
          slashHost (optional: gives the space a "/" menu; Code has its own) } */
  function create(o) {
    const ui = { section: o.section };
    const chip = o.chip;
    const chipLabel = chip && chip.querySelector(".pill-text");

    function active() { return activeOf(o.section); }
    function set(id) {
      LM.storage.updateSection(o.section, { skill: id || "" });
      render();
      if (o.onChange) o.onChange(active());
    }

    function render() {
      const s = active();
      if (chip) {
        chip.hidden = !s;
        if (chipLabel) chipLabel.textContent = s ? s.name : "";
        chip.setAttribute("aria-label", s ? s.name + " skill is on. Turn off" : "Turn off skill");
        chip.title = s ? "Turn off " + s.name : "";
        chip.disabled = !!(o.busy && o.busy());
      }
    }

    /* ---- the picker that opens from the "+" menu ---- */
    const pop = document.createElement("div");
    pop.className = "attach-menu skill-pop";
    pop.setAttribute("role", "menu");
    pop.setAttribute("aria-label", "Skills");
    pop.hidden = true;
    /* the "+" menu rebuilds its wrapper when it is created, so the picker is attached when first opened */

    function paintPop() {
      const cur = keyOf(o.section);
      const opts = [{ id: "", name: "No skill", description: "Use none" }].concat(all(o.section));
      pop.innerHTML = '<p class="skill-pop-head">Skills</p>' + opts.map(function (s) {
        const on = s.id === cur || (!s.id && !cur);
        return '<button type="button" role="menuitemradio" class="skill-opt' + (on ? " on" : "") + '" aria-checked="' + on + '" data-skill="' + esc(s.id) + '">' +
          '<span class="skill-opt-text"><span class="skill-opt-name">' + esc(s.name) + (s.id ? ' <i>/' + esc(s.id) + "</i>" : "") + "</span>" +
          (s.description ? '<small>' + esc(s.description) + "</small>" : "") + "</span>" +
          '<svg class="amt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></button>';
      }).join("") + '<a class="skill-pop-more" href="marketplace.html?tab=installed&amp;type=skills">Install or manage skills…</a>';
    }
    function setPop(open) {
      if (open && o.busy && o.busy()) return;
      if (open && !pop.isConnected) o.mount.appendChild(pop);
      pop.hidden = !open;
      o.mount.classList.toggle("skill-open", open);
      if (open) {
        paintPop();
        requestAnimationFrame(function () {
          pop.classList.add("open");
          const first = pop.querySelector(".skill-opt.on") || pop.querySelector(".skill-opt");
          if (first) first.focus();
        });
        document.addEventListener("pointerdown", onOutside, true);
      } else {
        pop.classList.remove("open");
        document.removeEventListener("pointerdown", onOutside, true);
      }
    }
    function onOutside(e) { if (!o.mount.contains(e.target)) setPop(false); }
    pop.addEventListener("click", function (e) {
      const b = e.target.closest("[data-skill]");
      if (!b) return;
      set(b.dataset.skill);
      setPop(false);
      o.input.focus();
    });
    pop.addEventListener("keydown", function (e) {
      const all = Array.prototype.slice.call(pop.querySelectorAll(".skill-opt"));
      const i = all.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); all[(i + 1) % all.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setPop(false); o.input.focus(); }
      else if (e.key === "Tab") setPop(false);
    });

    if (chip) chip.addEventListener("click", function () { if (!(o.busy && o.busy())) { set(""); o.input.focus(); } });
    if (LM.skills) LM.skills.onChange(function () { render(); if (!pop.hidden) paintPop(); updateSlash(); });

    /* ---- "/" menu (Lumina Bot): the whole message so far is "/" plus a few letters ---- */
    const slash = { el: null, items: [], idx: 0 };
    function closeSlash() { if (slash.el) slash.el.hidden = true; slash.items = []; }
    function paintSlash() {
      Array.prototype.forEach.call(slash.el.querySelectorAll(".slash-item"), function (b, i) {
        b.classList.toggle("on", i === slash.idx);
        b.setAttribute("aria-selected", i === slash.idx ? "true" : "false");
        if (i === slash.idx && b.scrollIntoView) b.scrollIntoView({ block: "nearest" });
      });
    }
    function updateSlash() {
      if (!slash.el) return;
      const m = /^\/([^\s/]*)$/.exec(o.input.value);
      if (!m || (o.busy && o.busy())) { closeSlash(); return; }
      const q = m[1].toLowerCase();
      const cmds = (o.commands || []).filter(function (c) { return c.id.indexOf(q) === 0; });
      slash.items = cmds.concat(all(o.section).filter(function (s) {
        return !q || s.id.indexOf(q) === 0 || s.name.toLowerCase().indexOf(q) >= 0;
      }));
      slash.idx = Math.min(slash.idx, Math.max(0, slash.items.length - 1));
      let html = '<p class="slash-head">' + (cmds.length ? "Commands and skills" : "Skills") + "</p>";
      html += slash.items.length ? slash.items.map(function (s, i) {
        return '<button type="button" class="slash-item" role="option" data-i="' + i + '"><span class="slash-name">/' + esc(s.id) + '</span><span class="slash-desc">' + esc(s.description || s.name) + "</span></button>";
      }).join("") : '<p class="slash-empty">No skill matches “/' + esc(q) + '”.</p>';
      html += '<a class="slash-more" href="marketplace.html?tab=installed&amp;type=skills">Install or manage skills…</a>';
      slash.el.innerHTML = html;
      slash.el.hidden = false;
      paintSlash();
    }
    function pickSlash(i) {
      const s = slash.items[i];
      if (!s) return;
      o.input.value = "";
      if (s.run) { closeSlash(); s.run(); return; }
      set(s.id);
      o.input.dispatchEvent(new Event("input", { bubbles: true }));
      closeSlash();
      o.input.focus();
    }
    if (o.slashHost) {
      slash.el = document.createElement("div");
      slash.el.className = "slash-menu";
      slash.el.setAttribute("role", "listbox");
      slash.el.setAttribute("aria-label", "Skills");
      slash.el.hidden = true;
      o.slashHost.appendChild(slash.el);
      slash.el.addEventListener("mousedown", function (e) {
        const b = e.target.closest(".slash-item");
        if (b) { e.preventDefault(); pickSlash(parseInt(b.dataset.i, 10)); } else e.preventDefault();
      });
      o.input.addEventListener("blur", function () { setTimeout(closeSlash, 120); });
      o.input.addEventListener("input", function () { slash.idx = 0; updateSlash(); });
      /* capture: runs before the space's own Enter handler */
      o.input.addEventListener("keydown", function (e) {
        if (slash.el.hidden || !slash.items.length) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          slash.idx = (slash.idx + (e.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length;
          paintSlash();
        } else if ((e.key === "Enter" && !e.shiftKey && !e.isComposing) || e.key === "Tab") {
          e.preventDefault(); e.stopImmediatePropagation(); pickSlash(slash.idx);
        } else if (e.key === "Escape") { e.preventDefault(); closeSlash(); }
      }, true);
    }

    /* "/name your message" typed whole: turn the skill on and return the rest (null = not a skill) */
    ui.consume = function (text) {
      const m = /^\/([a-z0-9:-]+)(?:\s+([\s\S]*))?$/i.exec(text);
      const s = m ? find(o.section, m[1].toLowerCase()) : null;
      if (!s) return null;
      set(s.id);
      closeSlash();
      return (m[2] || "").trim();
    };
    /* the row for the attach menu's `extras` */
    ui.extra = {
      id: "skill", label: "Skills",
      desc: function () { const k = active(); return k ? "On: " + k.name : "Type / to pick one"; },
      icon: LAYERS,
      open: function () { setPop(true); }
    };
    ui.active = active;
    ui.set = set;
    ui.render = render;
    render();
    return ui;
  }

  LM.skillsUI = { create: create, promptFor: promptFor, active: activeOf };
})();
