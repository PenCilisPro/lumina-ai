/* ==========================================================================
   Lumina AI — errors.html: the owner's list of errors from every app.
   Reads lumina_errors_list() (supabase/migrations/*_lumina_errors.sql),
   which only answers accounts with "admin": true in app_metadata.
   ========================================================================== */
(function () {
  "use strict";
  window.LM = window.LM || {};
  try { LM.storage.init(); if (LM.themes && LM.themes.apply) LM.themes.apply(); } catch (e) { /* default theme */ }

  const $ = function (id) { return document.getElementById(id); };
  const SOURCES = { server: "Server", web: "Website", desktop: "Desktop", ios: "iPhone", "ios-bot": "Lumina Bot" };
  let data = null;
  let source = "";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function ago(iso) {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " d ago";
  }

  function status(text) { $("erStatus").textContent = text; }

  async function rpc(fn, args) {
    const cfg = LM.supabaseConfig || {};
    const session = LM.auth && await LM.auth.getSession();
    if (!session) {
      const e = new Error("sign_in");
      e.code = "sign_in";
      throw e;
    }
    const r = await fetch(cfg.url.replace(/\/+$/, "") + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: { apikey: cfg.anonKey, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
      body: JSON.stringify(args || {})
    });
    const text = await r.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (e) { body = text; }
    if (!r.ok) {
      const e = new Error((body && body.message) || ("HTTP " + r.status));
      e.status = r.status;
      e.code = body && body.code;
      throw e;
    }
    return body;
  }

  function render() {
    const list = $("erList");
    if (!data) { list.innerHTML = ""; return; }
    const warnings = $("erWarnings").checked;
    const rows = (data.errors || []).filter(function (e) {
      return (!source || e.source === source) && (warnings || e.level !== "warning");
    });

    const totals = data.totals || {};
    const names = Object.keys(SOURCES).filter(function (k) { return totals[k]; });
    const totalsHtml = names.length
      ? '<div class="er-totals">' + names.map(function (k) {
          return '<span class="er-total"><strong>' + esc(totals[k]) + "</strong>" + esc(SOURCES[k]) + " today</span>";
        }).join("") + "</div>"
      : "";

    if (!rows.length) {
      list.innerHTML = totalsHtml + '<div class="er-empty">Nothing here' + (source ? " from " + esc(SOURCES[source]) : "") + ". " +
        (warnings ? "" : "Tick “Show recovered” to see times Lumina recovered on its own.") + "</div>";
      return;
    }

    list.innerHTML = totalsHtml + rows.map(function (e) {
      const daily = Array.isArray(e.daily) ? e.daily : [];
      const max = Math.max.apply(null, daily.concat([1]));
      const spark = '<span class="er-spark" title="Last 7 days">' + daily.map(function (n) {
        return '<i style="height:' + Math.max(1, Math.round(16 * n / max)) + 'px" title="' + esc(n) + '"></i>';
      }).join("") + "</span>";
      const meta = [
        "last " + esc(ago(e.last_at)),
        "first " + esc(ago(e.first_at)),
        e.people ? esc(e.people) + (e.people === 1 ? " person" : " people") : "",
        e.place ? esc(e.place) : "",
        e.page ? esc(e.page) : "",
        e.version ? "v" + esc(e.version) : "",
        e.device ? esc(e.device) : ""
      ].filter(Boolean).map(function (m) { return "<span>" + m + "</span>"; }).join("");
      return '<div class="er-item ' + (e.level === "warning" ? "warning" : "error") + '">' +
        '<div class="er-head">' +
          '<span class="er-tag ' + (e.level === "warning" ? "" : "error") + '">' + esc(SOURCES[e.source] || e.source) + (e.level === "warning" ? " · recovered" : "") + "</span>" +
          '<span class="er-kind">' + esc(e.kind) + "</span>" +
          '<span class="er-count">' + esc(e.count) + "× " + spark + "</span>" +
        "</div>" +
        '<div class="er-msg">' + esc(e.message || "(no message)") + "</div>" +
        '<div class="er-meta">' + meta + "</div>" +
        '<button type="button" class="er-fix" data-fp="' + esc(e.fingerprint) + '">Mark fixed</button>' +
      "</div>";
    }).join("");
  }

  async function load() {
    status("Loading…");
    try {
      data = await rpc("lumina_errors_list", { p_days: Number($("erDays").value) || 7 });
      const n = (data.errors || []).length;
      status(n ? "Updated " + new Date().toLocaleTimeString() + ". Times are when each error last happened." : "Updated " + new Date().toLocaleTimeString() + ".");
      render();
    } catch (err) {
      data = null;
      render();
      if (err.code === "sign_in") {
        status("");
        $("erList").innerHTML = '<div class="er-empty">Sign in to see errors. <a href="login.html?next=errors.html">Sign in</a></div>';
      } else if (err.code === "42501") {
        status("");
        $("erList").innerHTML = '<div class="er-empty">This page is only for Lumina\'s owner. To make an account the owner, run this once in Supabase → SQL editor:' +
          '<code class="er-code">update auth.users set raw_app_meta_data = raw_app_meta_data || \'{"admin":true}\' where email = \'you@example.com\';</code></div>';
      } else if (err.status === 404 || err.code === "PGRST202") {
        status("");
        $("erList").innerHTML = '<div class="er-empty">Error tracking isn\'t set up yet. Run <code>supabase/migrations/20261214000000_lumina_errors.sql</code> in Supabase → SQL editor.</div>';
      } else {
        status("Couldn't load errors: " + err.message);
      }
    }
  }

  $("erSources").addEventListener("click", function (e) {
    const b = e.target.closest("button[data-source]");
    if (!b) return;
    source = b.getAttribute("data-source");
    Array.prototype.forEach.call(this.querySelectorAll("button"), function (x) { x.classList.toggle("on", x === b); });
    render();
  });
  $("erWarnings").addEventListener("change", render);
  $("erDays").addEventListener("change", load);
  $("erRefresh").addEventListener("click", load);
  $("erList").addEventListener("click", async function (e) {
    const b = e.target.closest(".er-fix");
    if (!b) return;
    b.disabled = true;
    try {
      await rpc("lumina_errors_resolve", { p_fingerprint: b.getAttribute("data-fp") });
      data.errors = data.errors.filter(function (x) { return x.fingerprint !== b.getAttribute("data-fp"); });
      render();
    } catch (err) {
      b.disabled = false;
      status("Couldn't mark it fixed: " + err.message);
    }
  });

  load();
})();
