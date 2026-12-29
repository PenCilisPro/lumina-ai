/* Lumina AI — model + effort picker (one control, two views).
   Main view: effort level, the active model (tap to change), and a
   five-stop effort slider. Models view: the model list. Used by the chat
   top bar and the Lumina Code status bar.

   LM.ui.modelPicker(mount, {
     className, direction ("down"|"up"),
     models()      -> [{ value, label, desc, locked?, badge?, more? }]
                      more: listed inside the collapsible "More models" box
     onLocked(value)   a locked model was picked (open the upgrade sheet)
     short(label)      optional: shorter label for the trigger button
     context()         optional: -> LM.context.estimate() result for the open chat
     getModel()    -> value,      onModel(value),
     getEffort()   -> level key,  onEffort(key)
     defaultEffort     optional: the level the reset button goes back to
   }) -> { refresh(), disable(bool), setOpen(bool), isOpen }            */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const SVG = function (d, cls) {
    return '<svg class="icon ' + (cls || "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  };
  const I = {
    down: SVG('<path d="m6 9 6 6 6-6"/>', "mp-chev"),
    right: SVG('<path d="m9 6 6 6-6 6"/>'),
    left: SVG('<path d="m15 6-6 6 6 6"/>'),
    reset: SVG('<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>'),
    check: SVG('<path d="m5 12 5 5 9-10"/>', "mp-check")
  };

  let uid = 0;

  function modelPicker(mount, opts) {
    const esc = LM.ui.escapeHtml;
    const cfg = LM.config;
    const order = cfg.thinkingOrder;
    const levels = cfg.thinkingLevels;
    const defLevel = opts.defaultEffort || cfg.defaults.thinking;
    const id = "mp" + (++uid);

    let open = false;
    let disabled = false;
    let view = "main";
    let moreOpen = false;

    mount.classList.add("mp");
    if (opts.className) mount.classList.add(opts.className);
    if (opts.direction === "up") mount.classList.add("up");

    mount.innerHTML =
      '<button type="button" class="mp-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="' + id + '">' +
        '<span class="mp-name"></span><span class="mp-effort"></span>' + I.down +
      "</button>" +
      '<div class="mp-panel" id="' + id + '" role="dialog" aria-label="Model and effort" hidden>' +
        '<div class="mp-views">' +
          '<section class="mp-view mp-main">' +
            '<div class="mp-top">' +
              '<span class="mp-level" aria-hidden="true"></span>' +
              '<button type="button" class="mp-reset" title="Reset effort" aria-label="Reset effort">' + I.reset + "</button>" +
            "</div>" +
            '<button type="button" class="mp-model-link" aria-label="Change model">' +
              '<span class="mp-model-name"></span>' + I.right +
            "</button>" +
            '<div class="mp-slider" role="slider" tabindex="0" aria-label="Effort" ' +
                'aria-valuemin="1" aria-valuemax="' + order.length + '">' +
              '<div class="mp-track">' +
                '<div class="mp-fill"></div>' +
                order.map(function (k, i) {
                  return '<span class="mp-stop" style="--at:' + (i / (order.length - 1)) + '"></span>';
                }).join("") +
                '<div class="mp-knob"></div>' +
                /* Extra High and Ultra Brain: sparks rising off the knob (css/picker.css) */
                '<div class="mp-sparks" aria-hidden="true">' +
                  [0, 1, 2, 3, 4, 5].map(function (i) { return '<i style="--k:' + i + '"></i>'; }).join("") +
                "</div>" +
                '<span class="mp-ring" aria-hidden="true"></span>' +
              "</div>" +
            "</div>" +
            '<p class="mp-desc"></p>' +
            '<div class="mp-ctx" hidden></div>' +
          "</section>" +
          '<section class="mp-view mp-models" aria-label="Models">' +
            '<button type="button" class="mp-back">' + I.left + "<span>Models</span></button>" +
            '<div class="mp-list" role="listbox" aria-label="Model"></div>' +
          "</section>" +
        "</div>" +
      "</div>";

    const q = function (s) { return mount.querySelector(s); };
    const btn = q(".mp-btn");
    const panel = q(".mp-panel");
    const views = q(".mp-views");
    const main = q(".mp-main");
    const modelsView = q(".mp-models");
    const slider = q(".mp-slider");
    const track = q(".mp-track");
    const list = q(".mp-list");

    let renderedOnce = false;
    let burstTimer = 0;

    function effort() {
      const e = opts.getEffort();
      return order.indexOf(e) >= 0 ? e : defLevel;
    }

    function currentLabel() {
      const v = opts.getModel();
      const m = opts.models().find(function (x) { return x.value === v; });
      return m ? m.label : v || "";
    }

    function render() {
      const lv = effort();
      const idx = order.indexOf(lv);
      const pos = idx / (order.length - 1);
      q(".mp-name").textContent = opts.short ? opts.short(currentLabel()) : currentLabel();
      q(".mp-effort").textContent = levels[lv].label;
      q(".mp-level").textContent = levels[lv].label;
      q(".mp-model-name").textContent = currentLabel();
      q(".mp-desc").textContent = levels[lv].desc || "";
      q(".mp-reset").classList.toggle("shown", lv !== defLevel);
      renderContext();
      slider.style.setProperty("--pos", pos);
      slider.setAttribute("aria-valuenow", String(idx + 1));
      slider.setAttribute("aria-valuetext", levels[lv].label);
      mount.querySelectorAll(".mp-stop").forEach(function (s, i) { s.classList.toggle("on", i <= idx); });

      /* Extra High: the slider "powers up". Ultra Brain: it burns red, in an aura.
         Reaching either plays a one-time burst */
      const ultra = lv === "ultra";
      const max = ultra || lv === "xhigh";
      if (max && renderedOnce && !mount.classList.contains(ultra ? "is-ultra" : "is-max")) {
        mount.classList.remove("max-burst");
        void mount.offsetWidth;
        mount.classList.add("max-burst");
        clearTimeout(burstTimer);
        burstTimer = setTimeout(function () { mount.classList.remove("max-burst"); }, 900);
        if (navigator.vibrate) { try { navigator.vibrate([8, 40, 12]); } catch (e) { /* ignore */ } }
      }
      mount.classList.toggle("is-max", max);
      mount.classList.toggle("is-ultra", ultra);
      renderedOnce = true;

      const cur = opts.getModel();
      const all = opts.models();
      const optHtml = function (m) {
        const sel = m.value === cur;
        return '<button type="button" role="option" class="mp-opt' + (sel ? " selected" : "") + (m.locked ? " locked" : "") +
          '" aria-selected="' + sel + '" data-value="' + esc(m.value) + '"' +
          (m.locked ? ' data-locked="1" aria-label="' + esc(m.label + " — needs " + (m.badge || "an upgrade")) + '"' : "") + ">" +
          '<span class="mp-opt-body"><span class="mp-opt-label">' + esc(m.label) +
            (m.cost ? ' <span class="mp-cost" title="' + esc(LM.i18n.t("Bigger models use your daily limit faster.")) + '">' +
              esc(LM.i18n.t("{n}× usage", { n: m.cost })) + "</span>" : "") + "</span>" +
          (m.desc ? '<span class="mp-opt-desc">' + esc(m.desc) + "</span>" : "") + "</span>" +
          (m.locked ? '<span class="mp-badge">' + esc(m.badge || "Upgrade") + "</span>" : I.check) + "</button>";
      };
      const mainOpts = all.filter(function (m) { return !m.more; });
      const more = all.filter(function (m) { return m.more; });
      if (more.some(function (m) { return m.value === cur; })) moreOpen = true;
      list.innerHTML = mainOpts.map(optHtml).join("") +
        (more.length
          ? '<div class="mp-more' + (moreOpen ? " open" : "") + '">' +
              '<button type="button" class="mp-more-btn" aria-expanded="' + moreOpen + '">' +
                "<span>More models</span>" + I.down + "</button>" +
              '<div class="mp-more-list"><div class="mp-more-inner">' + more.map(optHtml).join("") + "</div></div>" +
            "</div>"
          : "");
      if (!moreOpen) list.querySelectorAll(".mp-more-list .mp-opt").forEach(function (o) { o.tabIndex = -1; });
    }

    function renderContext() {
      const box = q(".mp-ctx");
      const c = opts.context && opts.context();
      if (!c) { box.hidden = true; return; }
      const C = LM.context;
      box.hidden = false;
      box.innerHTML =
        '<div class="mp-ctx-row"><span>Context window</span><b>' +
          (c.tokens ? "≈" + C.fmtPct(c.pct) + " of " : "") + C.fmtTokens(c.window) + "</b></div>" +
        '<div class="mp-ctx-bar" role="meter" aria-label="Context window used" aria-valuemin="0" aria-valuemax="100" ' +
          'aria-valuenow="' + Math.round(c.pct) + '"><span style="width:' + Math.max(c.tokens ? 1.5 : 0, c.pct) + '%"></span></div>' +
        (c.dropped
          ? '<p class="mp-ctx-note">' + esc((c.dropped === 1 ? LM.i18n.t("The oldest message is no longer sent. Lumina reads the last {sent}.", { sent: c.sent }) : LM.i18n.t("The {n} oldest messages are no longer sent. Lumina reads the last {sent}.", { n: c.dropped, sent: c.sent }))) + "</p>"
          : "");
    }

    function fitHeight() {
      const el = view === "main" ? main : modelsView;
      views.style.height = el.offsetHeight + "px";
    }

    function showView(v, focus) {
      view = v;
      mount.classList.toggle("on-models", v === "models");
      main.inert = v !== "main";
      modelsView.inert = v !== "models";
      fitHeight();
      if (!focus) return;
      const f = v === "models" ? (list.querySelector(".selected") || list.querySelector(".mp-opt")) : q(".mp-model-link");
      if (f) f.focus({ preventScroll: true });
    }

    function setOpen(v) {
      if (open === v || (v && disabled)) return;
      open = v;
      btn.setAttribute("aria-expanded", v ? "true" : "false");
      mount.classList.toggle("open", v);
      if (v) {
        render();
        panel.hidden = false;
        showView("main", false);
        requestAnimationFrame(function () {
          panel.classList.add("in");
          fitHeight();
          slider.focus({ preventScroll: true });
        });
      } else {
        panel.classList.remove("in");
        panel.hidden = true;
      }
    }

    function setEffortIdx(i) {
      i = Math.max(0, Math.min(order.length - 1, i));
      if (order[i] === effort()) return;
      opts.onEffort(order[i]);
      render();
      fitHeight(); /* a longer description can take a second line */
    }

    /* ---- slider: drag, tap, keys ---- */
    function idxFromX(x) {
      const r = track.getBoundingClientRect();
      const pad = r.height / 2; /* stops sit inside the rounded ends */
      const t = (x - r.left - pad) / Math.max(1, r.width - pad * 2);
      return Math.round(Math.max(0, Math.min(1, t)) * (order.length - 1));
    }

    let dragging = false;
    slider.addEventListener("pointerdown", function (e) {
      if (disabled || e.button > 0) return;
      dragging = true;
      slider.setPointerCapture(e.pointerId);
      slider.classList.add("dragging");
      setEffortIdx(idxFromX(e.clientX));
    });
    slider.addEventListener("pointermove", function (e) {
      if (dragging) setEffortIdx(idxFromX(e.clientX));
    });
    function endDrag() { dragging = false; slider.classList.remove("dragging"); }
    slider.addEventListener("pointerup", endDrag);
    slider.addEventListener("pointercancel", endDrag);

    slider.addEventListener("keydown", function (e) {
      const i = order.indexOf(effort());
      let n = null;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") n = i + 1;
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") n = i - 1;
      else if (e.key === "Home") n = 0;
      else if (e.key === "End") n = order.length - 1;
      if (n === null) return;
      e.preventDefault();
      setEffortIdx(n);
    });

    q(".mp-reset").addEventListener("click", function () {
      setEffortIdx(order.indexOf(defLevel));
      slider.focus({ preventScroll: true });
    });

    q(".mp-model-link").addEventListener("click", function () { showView("models", true); });
    q(".mp-back").addEventListener("click", function () { showView("main", true); });

    list.addEventListener("click", function (e) {
      const mb = e.target.closest(".mp-more-btn");
      if (mb) {
        moreOpen = !moreOpen;
        mb.parentNode.classList.toggle("open", moreOpen);
        mb.setAttribute("aria-expanded", String(moreOpen));
        mb.parentNode.querySelectorAll(".mp-more-list .mp-opt").forEach(function (o) { o.tabIndex = moreOpen ? 0 : -1; });
        setTimeout(fitHeight, 0);
        setTimeout(fitHeight, 280);
        return;
      }
      const o = e.target.closest(".mp-opt");
      if (!o) return;
      if (o.dataset.locked) {
        setOpen(false);
        if (opts.onLocked) opts.onLocked(o.dataset.value);
        return;
      }
      if (o.dataset.value !== opts.getModel()) opts.onModel(o.dataset.value);
      render();
      showView("main", true);
    });
    list.addEventListener("keydown", function (e) {
      const items = Array.prototype.slice.call(list.querySelectorAll(".mp-opt, .mp-more-btn"))
        .filter(function (x) { return moreOpen || !x.closest(".mp-more-list"); });
      const i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length];
        if (n) n.focus();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        showView("main", true);
      }
    });

    btn.addEventListener("click", function () { setOpen(!open); });
    btn.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOpen(true); }
    });

    panel.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (view === "models") showView("main", true);
        else { setOpen(false); btn.focus(); }
      } else if (e.key === "Tab") {
        /* keep focus inside the open view */
        const f = Array.prototype.slice.call((view === "main" ? main : modelsView)
          .querySelectorAll("button:not([disabled]), [tabindex='0']"))
          .filter(function (x) { return x.offsetParent !== null; });
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });

    document.addEventListener("pointerdown", function (e) {
      if (open && !mount.contains(e.target)) setOpen(false);
    });

    render();

    return {
      refresh: render,
      setOpen: setOpen,
      get isOpen() { return open; },
      disable: function (d) {
        disabled = !!d;
        btn.disabled = disabled;
        mount.classList.toggle("disabled", disabled);
        if (disabled) setOpen(false);
      }
    };
  }

  LM.ui = LM.ui || {};
  LM.ui.modelPicker = modelPicker;
})();
