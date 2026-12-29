/* Lumina Code in the background (see service.js). */
"use strict";

const fs = require("fs");

/* the publishable Supabase settings, read from js/supabase-config.js */
function readSupabase(files) {
  if (process.env.LUMINA_SUPABASE_URL && process.env.LUMINA_SUPABASE_KEY) {
    return { url: process.env.LUMINA_SUPABASE_URL, key: process.env.LUMINA_SUPABASE_KEY };
  }
  for (const f of files) {
    try {
      const s = fs.readFileSync(f, "utf8");
      const url = /url:\s*"([^"]+)"/.exec(s), key = /anonKey:\s*"([^"]+)"/.exec(s);
      if (url && key) return { url: url[1], key: key[1] };
    } catch (e) { /* try the next */ }
  }
  return null;
}

module.exports = {
  createService: require("./service").createService,
  folders: require("./folders"),
  relay: require("./relay"),
  agent: require("./agent"),
  readSupabase: readSupabase
};
