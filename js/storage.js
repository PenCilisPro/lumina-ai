/* Lumina AI — local persistence: conversations and settings. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K_CONV = "lumina.conversations.v1";
  const K_SET = "lumina.settings.v1";

  const DEFAULTS = {
    general: {
      enterToSend: true,
      compact: false,          // mirror of appearance.density === "compact"
      animations: true
    },
    appearance: {
      theme: "lumina-dark",    // lumina-dark|midnight|aurora|deep-space|light
      customBase: "dark",      // used when theme === "custom"
      accent: "blue",          // blue|purple|indigo|violet|cyan
      background: "solid",     // solid|subtle|gradient
      messageStyle: "bubbles", // bubbles|full
      sidebarStyle: "solid",   // solid|glass|minimal
      fontSize: "medium",      // small|medium|large
      density: "comfortable",  // comfortable|compact
      radius: "medium"         // small|medium|large
    },
    ai: {
      defaultModel: LM.config.defaults.model,
      thinking: LM.config.defaults.thinking, // light|medium|high|xhigh
      skill: "",                // active skill key from LM.config.skills ("" = none)
      showLegacyModels: false,  // list LM.config.legacyModels in the picker
      temperature: 0.7,
      streaming: true,
      systemPrompt: "",
      responseLength: "balanced" // concise|balanced|detailed
    },
    chat: {
      saveHistory: true,
      autoName: true,
      showTimestamps: false,
      confirmDelete: true
    },
    connection: {
      backendUrl: ""           // optional override of config.backend.chatUrl
    },
    code: {
      model: "code",           // Lumina Code tab model: "code" | "guard"
      skill: "",               // skill that is on in Lumina Code ("" = none)
      autoCompact: false       // desktop: /autocompact — compact a session near the context limit
    },
    bot: {
      skill: "",               // skill that is on in Lumina Bot ("" = none)
      model: "Lumina Flash 1.5", // like the iPhone app: quick, and on every plan
      thinking: "light",       // the bot's own thinking slider: light|medium|high|xhigh
      useConnectors: false,
      checkIn: "",             // daily check-in: "on" | "off" ("" = on in the desktop app only)
      checkInMinutes: 540,     // after midnight; 540 = 9:00
      callLanguage: "auto",    // auto|en-US|th-TH
      voiceSpeed: 1,
      voiceVolume: 1,
      voices: {},              // companion id -> { en: voiceURI, th: voiceURI }
      callSounds: true,
      replySound: false,
      ringtone: "moonbeam"     // js/bot-sound.js
    }
  };

  /* Settings that no longer have a control on the Settings page. They are
     pinned to their defaults on every load so an old saved value can't
     leave someone stuck with, say, history off and no switch to turn it
     back on. The thinking level and model are still set from the picker. */
  const PINNED = {
    general: ["enterToSend", "compact", "animations"],
    appearance: ["customBase", "background", "messageStyle", "sidebarStyle", "fontSize", "density", "radius"],
    ai: ["temperature", "streaming"],
    chat: ["saveHistory", "autoName", "showTimestamps", "confirmDelete"],
    connection: ["backendUrl"]
  };

  let settings = null;
  let conversations = [];

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function deepMerge(base, extra) {
    if (!extra || typeof extra !== "object") return base;
    for (const k in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, k)) {
        if (extra[k] && typeof extra[k] === "object" && !Array.isArray(extra[k]) &&
            base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) {
          deepMerge(base[k], extra[k]);
        } else if (extra[k] !== undefined && extra[k] !== null) {
          base[k] = extra[k];
        }
      }
    }
    return base;
  }

  function persistSettings() {
    try {
      localStorage.setItem(K_SET, JSON.stringify(settings));
    } catch (e) {
      if (LM.ui) LM.ui.toast("Could not save settings (storage may be full).", "error");
    }
  }

  function persistConversations() {
    try {
      localStorage.setItem(K_CONV, JSON.stringify(conversations));
      return true;
    } catch (e) {
      if (LM.ui) LM.ui.toast("Storage is full — try deleting some old conversations.", "error");
      return false;
    }
  }

  const storage = {
    init: function () {
      try {
        settings = deepMerge(clone(DEFAULTS), JSON.parse(localStorage.getItem(K_SET) || "{}"));
      } catch (e) {
        settings = clone(DEFAULTS);
      }
      Object.keys(PINNED).forEach(function (sec) {
        PINNED[sec].forEach(function (k) { settings[sec][k] = DEFAULTS[sec][k]; });
      });
      delete settings.general.language;   /* replies always follow the user's language */
      if (settings.appearance.theme === "custom") settings.appearance.theme = "lumina-dark";
      try {
        conversations = JSON.parse(localStorage.getItem(K_CONV) || "[]");
      } catch (e) {
        conversations = [];
      }
      if (!Array.isArray(conversations)) conversations = [];
      conversations = conversations.filter(function (c) {
        return c && typeof c === "object" && c.id && Array.isArray(c.messages);
      });
      /* nothing is streaming yet: a reply cut off by closing the page is
         marked `pending` and picked up again by js/chat.js */
      conversations.forEach(function (c) { c.messages.forEach(function (m) { if (m) { delete m.streaming; delete m.statusText; delete m.connectionLost; } }); });
      const modelNames = Object.keys(LM.config.models);
      const legacy = LM.config.legacyModelNames || {};

      /* remap old model names (e.g. after a rename) */
      conversations.forEach(function (c) {
        if (c.model && !modelNames.includes(c.model) && legacy[c.model]) {
          c.model = legacy[c.model];
        }
      });
      if (settings.ai.defaultModel && !modelNames.includes(settings.ai.defaultModel)) {
        settings.ai.defaultModel = legacy[settings.ai.defaultModel] || LM.config.defaults.model;
      }
      if (modelNames.length && modelNames.indexOf(settings.ai.defaultModel) === -1) {
        settings.ai.defaultModel = LM.config.defaults.model;
      }
      persistSettings();
      persistConversations();
    },

    /* ---------------- settings ---------------- */
    getSettings: function () { return settings; },

    updateSection: function (section, patch) {
      if (!settings[section]) return settings;
      deepMerge(settings[section], patch || {});
      persistSettings();
      return settings;
    },

    setDensity: function (compact) {
      settings.appearance.density = compact ? "compact" : "comfortable";
      settings.general.compact = compact;
      persistSettings();
    },

    resetSettings: function () {
      try { localStorage.removeItem(K_SET); } catch (e) { /* ignore */ }
      settings = clone(DEFAULTS);
      persistSettings();
    },

    /* ---------------- conversations ---------------- */
    listConversations: function () {
      return conversations.slice().sort(function (a, b) {
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
    },

    getConversation: function (id) {
      for (let i = 0; i < conversations.length; i++) {
        if (conversations[i].id === id) return conversations[i];
      }
      return null;
    },

    saveConversation: function (conv) {
      conv.updatedAt = Date.now();
      const idx = conversations.findIndex(function (c) { return c.id === conv.id; });
      if (idx >= 0) conversations[idx] = conv;
      else conversations.push(conv);
      persistConversations();
      changed("save", [conv.id]);
    },

    /* a reply that finished on the server is written into its chat. The
       smallest possible step forward: a change made on another device since
       then is newer and wins (js/sync.js). */
    settleConversation: function (conv) {
      if (!storage.getConversation(conv.id)) return;
      conv.updatedAt = (conv.updatedAt || 0) + 1;
      persistConversations();
      changed("save", [conv.id]);
    },

    /* write what's in memory to the device, without counting it as an edit */
    keep: function () { persistConversations(); },

    deleteConversation: function (id) {
      conversations = conversations.filter(function (c) { return c.id !== id; });
      persistConversations();
      changed("delete", [id]);
    },

    clearAllConversations: function () {
      const ids = conversations.map(function (c) { return c.id; });
      conversations = [];
      try { localStorage.removeItem(K_CONV); } catch (e) { /* ignore */ }
      changed("delete", ids);
    },

    /* ---------------- account sync (js/sync.js) ----------------
       These apply changes that came from the server: they keep the
       server's updatedAt and don't report back as local edits.         */
    onChange: null,  /* fn(type: "save"|"delete", ids[]) — set by js/sync.js */

    applyRemote: function (conv) {
      const idx = conversations.findIndex(function (c) { return c.id === conv.id; });
      if (idx >= 0) conversations[idx] = conv;
      else conversations.push(conv);
      persistConversations();
    },

    removeRemote: function (id) {
      const before = conversations.length;
      conversations = conversations.filter(function (c) { return c.id !== id; });
      if (conversations.length !== before) persistConversations();
    },

    /* another account signed in on this device: its chats aren't ours */
    forgetLocal: function () {
      conversations = [];
      try { localStorage.removeItem(K_CONV); localStorage.removeItem(K_DELETES); } catch (e) { /* ignore */ }
    }
  };

  /* Deletions are queued here for js/sync.js (map id -> ms), so a delete
     made on a page that doesn't run the sync (e.g. Settings → Delete
     all) still reaches the account next time it syncs, instead of the
     chat coming back from the server.                                   */
  const K_DELETES = "lumina.sync.deletes.v1";
  function markDeleted(ids) {
    try {
      const q = JSON.parse(localStorage.getItem(K_DELETES) || "{}") || {};
      const now = Date.now();
      ids.forEach(function (id) { q[id] = now; });
      localStorage.setItem(K_DELETES, JSON.stringify(q));
    } catch (e) { /* storage blocked */ }
  }

  function changed(type, ids) {
    if (type === "delete") markDeleted(ids);
    if (typeof storage.onChange === "function" && ids.length) {
      try { storage.onChange(type, ids); } catch (e) { /* sync must never break saving */ }
    }
  }

  LM.storage = storage;
})();
