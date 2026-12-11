/* ==========================================================================
   Lumina AI — admin dashboard (admin.html)
   --------------------------------------------------------------------------
   Reads one report from Supabase, lumina_admin_stats(days), which refuses
   anyone whose app_metadata lacks "admin": true (see
   supabase/migrations/*_lumina_telemetry.sql). Nothing is computed or
   stored here.

   Error messages come from anyone who can load the site, so every value is
   written with textContent, never as HTML.
   ========================================================================== */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function pct(n, d) {
    return d ? Math.round((n / d) * 100) + "%" : "—";
  }

  function when(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function dayLabel(iso) {
    const d = new Date(iso + "T00:00:00Z");
    return isNaN(d) ? iso : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  }

  function tile(label, value, detail) {
    const t = el("div", "adm-tile");
    t.appendChild(el("div", "adm-tile-label", label));
    t.appendChild(el("div", "adm-tile-value", value));
    t.appendChild(el("div", "adm-tile-detail", detail));
    return t;
  }

  function table(headers, rows, numericCols) {
    const t = el("table", "adm-table");
    const thead = el("thead");
    const hr = el("tr");
    headers.forEach(function (h, i) {
      const th = el("th", numericCols.indexOf(i) >= 0 ? "num" : "", h);
      th.scope = "col";
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    t.appendChild(thead);
    const tb = el("tbody");
    rows.forEach(function (r) {
      const tr = el("tr");
      r.forEach(function (cell, i) {
        const td = el("td", numericCols.indexOf(i) >= 0 ? "num" : "");
        if (cell instanceof Node) td.appendChild(cell); else td.textContent = cell == null ? "" : String(cell);
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  function render(s) {
    const tiles = $("adm-tiles");
    tiles.textContent = "";
    tiles.appendChild(tile("Signups", s.signups, "in the last " + s.days + " days · " + s.total_users + " in all"));
    const a = s.activation;
    tiles.appendChild(tile("Got a good first answer", pct(a.activated, a.eligible),
      a.eligible ? a.activated + " of " + a.eligible + " new users · first try worked for " + a.first_answer_ok
                 : "no new users since tracking began"));
    tiles.appendChild(tile("Came back next day", pct(s.day1.returned, s.day1.eligible),
      s.day1.eligible ? s.day1.returned + " of " + s.day1.eligible + " who signed up before today" : "not enough data yet"));
    tiles.appendChild(tile("Came back in week 2", pct(s.day7.returned, s.day7.eligible),
      s.day7.eligible ? s.day7.returned + " of " + s.day7.eligible + " · used Lumina 7 to 13 days after signup" : "needs signups at least 7 days old"));

    $("adm-tracking").textContent = s.tracking_since
      ? "First answers have been recorded since " + when(s.tracking_since) + ". Users whose first message came earlier are left out of the first-answer rate."
      : "No first answers recorded yet. The rate fills in once the updated server has answered a new user.";

    const daily = $("adm-daily");
    daily.textContent = "";
    daily.appendChild(table(
      ["Day (UTC)", "Signups", "Active users", "New users with a good first answer"],
      (s.daily || []).map(function (d) { return [dayLabel(d.day), d.signups, d.active, d.activated]; }),
      [1, 2, 3]
    ));

    const errs = $("adm-errors");
    errs.textContent = "";
    $("adm-errors-today").textContent = s.errors_today + " today";
    if (!s.errors || !s.errors.length) {
      errs.appendChild(el("p", "muted", "No errors in the last 7 days."));
    } else {
      errs.appendChild(table(
        ["Count", "Where", "Error", "Last seen"],
        s.errors.map(function (e) {
          const what = el("div");
          what.appendChild(el("div", "adm-err-msg", (e.kind ? e.kind + ": " : "") + e.message));
          what.appendChild(el("div", "adm-err-place", [e.place, e.page, e.version && "v" + e.version].filter(Boolean).join(" · ")));
          return [e.count, e.source, what, when(e.last_at)];
        }),
        [0]
      ));
    }
    $("adm-updated").textContent = "Updated " + when(new Date().toISOString());
  }

  function showMessage(text) {
    $("adm-body").hidden = true;
    const m = $("adm-message");
    m.hidden = false;
    m.textContent = text;
  }

  let days = 30;

  async function load() {
    const status = $("adm-updated");
    status.textContent = "Loading…";
    let client;
    try { client = await LM.auth.getClient(); }
    catch (e) { showMessage("Could not reach Supabase: " + (e.message || e)); return; }
    if (!client) { showMessage("Supabase isn't configured in js/supabase-config.js."); return; }
    const r = await client.rpc("lumina_admin_stats", { p_days: days });
    if (r.error) {
      const code = r.error.code || "";
      if (code === "42501") showMessage("This page is for Lumina admins.");
      else if (code === "PGRST202" || code === "42883") showMessage("The analytics tables aren't installed yet. Run supabase/migrations/20261211000000_lumina_telemetry.sql.");
      else showMessage("Could not load the numbers: " + (r.error.message || code));
      return;
    }
    $("adm-message").hidden = true;
    $("adm-body").hidden = false;
    render(r.data);
  }

  async function init() {
    const session = await LM.auth.gate("app");
    if (!session) {
      if (!LM.auth.isConfigured()) showMessage("Supabase isn't configured in js/supabase-config.js.");
      return; /* otherwise the gate is sending them to sign in */
    }
    document.querySelectorAll("[data-days]").forEach(function (b) {
      b.addEventListener("click", function () {
        days = Number(b.getAttribute("data-days")) || 30;
        document.querySelectorAll("[data-days]").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
        load();
      });
    });
    $("adm-refresh").addEventListener("click", load);
    load();
  }

  LM.admin = { init: init };
})();
