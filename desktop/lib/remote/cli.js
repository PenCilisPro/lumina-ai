/* `lumina serve` and `lumina folders`: Lumina Code in the background, in a
   terminal. Same service as the desktop app's tray mode, with its own
   settings in ~/.lumina/remote.json, so it shows up as a separate
   computer ("… (terminal)") in the device list on your phone.
     lumina serve [--allow <folder>]   run until Ctrl+C
     lumina folders                    list the allowed folders
     lumina folders add <folder>       allow one
     lumina folders remove <name|id>   stop allowing one               */
"use strict";

const os = require("os");
const path = require("path");
const remote = require("./index");

const DIR = path.join(os.homedir(), ".lumina");
const CONFIG = path.join(DIR, "remote.json");

function stamp() { return new Date().toTimeString().slice(0, 8); }

function listFolders(c) {
  if (!c.folders.length) { console.log(" No folders allowed yet. Add one with: lumina folders add <folder>"); return; }
  c.folders.forEach(function (f) { console.log(" " + f.name + "  " + f.path); });
}

function foldersCommand(args) {
  const c = remote.folders.load(CONFIG);
  const sub = args[0];
  if (!sub || sub === "list") { listFolders(c); return 0; }
  if (sub === "add") {
    const f = remote.folders.add(c, path.resolve(args[1] || "."), args[2]);
    remote.folders.save(CONFIG, c);
    console.log(" Allowed " + f.path + ". Lumina on your phone or the web can now send work there while `lumina serve` runs.");
    return 0;
  }
  if (sub === "remove") {
    const key = args.slice(1).join(" ");
    const match = c.folders.find(function (f) { return f.name === key || f.id === key; });
    const ok = remote.folders.remove(c, match ? match.id : path.resolve(key || "."));
    remote.folders.save(CONFIG, c);
    console.log(ok ? " Removed." : " That folder wasn't on the list.");
    return ok ? 0 : 1;
  }
  console.log(" Usage: lumina folders [add <folder> | remove <name>]");
  return 1;
}

/* ctx: { token, backend, supabaseFiles, bold, dim } from bin/lumina.js */
async function serve(args, ctx) {
  const dim = ctx.dim || function (s) { return s; };
  const supabase = remote.readSupabase(ctx.supabaseFiles || []);
  if (!supabase) throw new Error("Supabase settings not found. Set LUMINA_SUPABASE_URL and LUMINA_SUPABASE_KEY.");
  if (!(await ctx.token())) throw new Error("Sign in first: lumina login");

  const c = remote.folders.load(CONFIG);
  const allow = args.indexOf("--allow");
  if (allow >= 0) remote.folders.add(c, path.resolve(args[allow + 1] || "."));
  if (!c.folders.length) {
    /* typed in a project folder: that's the folder they mean */
    const here = process.cwd();
    if (remote.folders.tooBroad(here)) throw new Error("No folders allowed yet. Run this in a project folder, or: lumina serve --allow <folder>");
    remote.folders.add(c, here);
    console.log(" Allowed this folder: " + here);
  }
  c.enabled = true;
  remote.folders.save(CONFIG, c);

  const tools = require("../tools");
  let last = "";
  const svc = remote.createService({
    configFile: CONFIG,
    historyDir: path.join(DIR, "remote-tasks"),
    kind: "cli",
    supabase: supabase,
    backend: ctx.backend,
    token: ctx.token,
    tools: tools,
    log: function (m) { console.log(dim(" " + stamp() + " " + m)); },
    onChange: function (s) {
      const line = s.state === "working" ? (s.waiting ? "Waiting for your answer on your phone or the web" : "Working: " + (s.task && s.task.prompt))
        : s.state === "online" ? "Online. Send work from Lumina Code on your phone or the web (Runs on: this computer)."
        : s.state === "signed-out" ? "Signed out. Run lumina login, then lumina serve again."
        : s.state === "error" ? "Problem: " + s.error
        : "Off";
      if (line !== last) { last = line; console.log(" " + stamp() + " " + line); }
    }
  });
  console.log(" Lumina Code is running in the background as " + svc.status().deviceName + ".");
  console.log(dim(" Allowed folders:"));
  svc.status().folders.forEach(function (f) { console.log(dim("   " + f.name + "  " + f.path)); });
  console.log(dim(" Commands and edits ask on your phone first. Ctrl+C stops.") + "\n");
  svc.start();
  await new Promise(function (resolve) {
    function quit() { console.log("\n Stopping…"); svc.stop().then(resolve); }
    process.once("SIGINT", quit);
    process.once("SIGTERM", quit);
  });
  return 0;
}

module.exports = { serve: serve, foldersCommand: foldersCommand, CONFIG: CONFIG };
