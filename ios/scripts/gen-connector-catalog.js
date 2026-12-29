#!/usr/bin/env node
/* Writes ConnectorCatalog.swift for the Lumina app (ios/Lumina) and Lumina Bot
   (ios-bot/LuminaBot) from server/connectors.js (CATALOG), and copies any logo the
   Bot is missing from the main app's Assets.xcassets/Connectors. Also writes
   js/connector-catalog.js, so the marketplace page can show the list before
   (or without) an answer from the server.
   A service has a logo when Assets.xcassets/Connectors/<id>.imageset exists.
   Run after changing the catalog:  node ios/scripts/gen-connector-catalog.js
   test/connectors-catalog.test.js fails when the two drift apart. */
"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const TARGETS = [path.join(root, "ios", "Lumina"), path.join(root, "ios-bot", "LuminaBot")];
const ASSETS = path.join(TARGETS[0], "Assets.xcassets", "Connectors");

function swiftString(s) { return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"'; }

function render(catalog) {
  const logo = function (id) { return fs.existsSync(path.join(ASSETS, id + ".imageset")); };
  const rows = [
    { id: "github", kind: "github", label: "GitHub", desc: "Repos, issues and pull requests", url: "", color: "#181717", cat: "dev" },
    { id: "google", kind: "google", label: "Google", desc: "Gmail, Drive and Calendar (read-only)", url: "", color: "#4285F4", cat: "productivity" }
  ].concat(catalog.map(function (c) { return Object.assign({ kind: "mcp" }, c); }));
  const lines = rows.map(function (c) {
    return "        ConnectorInfo(id: " + swiftString(c.id) + ", kind: " + swiftString(c.kind) + ", label: " + swiftString(c.label) +
      ", summary: " + swiftString(c.desc) + ", url: " + swiftString(c.url) + ", color: " + swiftString(c.color) +
      ", hasLogo: " + (logo(c.id) ? "true" : "false") + ", needsApp: " + (c.app ? "true" : "false") + ", cat: " + swiftString(c.cat || "") + ")";
  });
  return "// Generated from server/connectors.js (CATALOG) by ios/scripts/gen-connector-catalog.js.\n" +
    "// Logos are in Assets.xcassets/Connectors. Don't edit by hand: change the catalog and run the script.\n\n" +
    "import Foundation\n\nextension ConnectorInfo {\n    static let catalog: [ConnectorInfo] = [\n" +
    lines.join(",\n") + "\n    ]\n}\n";
}

function outFile(target) { return path.join(target, "Core", "ConnectorCatalog.swift"); }

/* the same list for the website and the desktop app */
const WEB = path.join(root, "js", "connector-catalog.js");
function renderWeb(catalog) {
  return "/* Generated from server/connectors.js (CATALOG) by ios/scripts/gen-connector-catalog.js.\n   Don't edit by hand: change the catalog and run the script. */\n" +
    "window.LM = window.LM || {};\nLM.connectorCatalog = [\n" + catalog.map(function (c) { return "  " + JSON.stringify(c); }).join(",\n") + "\n];\n";
}

module.exports = { WEB: WEB, renderWeb: renderWeb, render: render, TARGETS: TARGETS, outFile: outFile };

if (require.main === module) {
  const { CATALOG } = require(path.join(root, "server", "connectors.js"));
  const ids = new Set(["github", "google"].concat(CATALOG.map(function (c) { return c.id; })));
  fs.writeFileSync(WEB, renderWeb(CATALOG));
  for (const target of TARGETS) {
    const assets = path.join(target, "Assets.xcassets", "Connectors");
    if (target !== TARGETS[0]) {
      for (const name of fs.readdirSync(ASSETS)) {
        const id = name.replace(/\.imageset$/, "");
        if (name.endsWith(".imageset") && ids.has(id) && !fs.existsSync(path.join(assets, name))) {
          fs.cpSync(path.join(ASSETS, name), path.join(assets, name), { recursive: true });
        }
      }
    }
    fs.writeFileSync(outFile(target), render(CATALOG));
    console.log("wrote " + path.relative(root, outFile(target)) + " (" + ids.size + " services)");
  }
}
