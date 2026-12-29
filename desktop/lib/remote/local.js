/* Lumina Bot's jobs from this computer's own window (js/bot-work.js): the
   same runner, folders and rules as work sent from a phone (agent.js), with
   the events kept here instead of in the relay. The window can reload while
   a job runs: events() gives it everything so far.                      */
"use strict";

const folders = require("./folders");
const agent = require("./agent");

const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/* o: { configFile, historyDir, tools, backend, token, fetch, emit(id, event), log } */
function createLocal(o) {
  const jobs = {};
  const history = agent.historyStore(o.historyDir);

  function put(id, kind, data) {
    const j = jobs[id], e = { id: ++j.last, kind: kind, data: data };
    j.events.push(e);
    if (kind !== "answer" && kind !== "stop") o.emit(id, e);
    if (kind === "status") j.over = true;
  }
  const relay = {
    post: async function (id, kind, data) { put(id, kind, data); },
    setStatus: async function () {},
    eventsAfter: async function (id, after, kinds) { return jobs[id].events.filter(function (e) { return e.id > after && kinds.indexOf(e.kind) >= 0; }); }
  };

  return {
    folders: function () { return folders.publicList(folders.load(o.configFile)); },
    /* q: { id, prompt, model, folderId, parentId } */
    start: function (q) {
      q = q || {};
      const id = String(q.id || "");
      if (!ID.test(id) || jobs[id]) throw new Error("That job was already started.");
      if (!/^lumina-[a-z0-9-]{2,40}$/.test(String(q.model || ""))) throw new Error("Unknown model.");
      const where = folders.resolve(folders.load(o.configFile), q.folderId);
      if (where.error) throw new Error(where.error);
      Object.keys(jobs).filter(function (k) { return jobs[k].over; }).slice(0, -20).forEach(function (k) { delete jobs[k]; });
      const j = jobs[id] = { events: [], last: 0, over: false };
      const task = { id: id, prompt: String(q.prompt || "").slice(0, 20000), model: "bot:" + q.model, mode: "ask" };
      j.done = agent.runTask({
        task: task, cwd: where.cwd, folder: where.folder, relay: relay, tools: o.tools, backend: o.backend, token: o.token, fetch: o.fetch,
        history: q.parentId ? history.load(q.parentId) : null, log: o.log, checkMs: 120, flushMs: 100
      }).then(function (out) { history.save(id, out.messages); }).catch(function (e) { if (!j.over) put(id, "status", { status: "failed", error: String(e && e.message || e) }); });
      return true;
    },
    events: function (id) { return jobs[id] ? jobs[id].events.filter(function (e) { return e.kind !== "answer" && e.kind !== "stop"; }) : null; },
    answer: function (id, askId, choice) { if (jobs[id] && !jobs[id].over) put(id, "answer", { askId: String(askId || ""), choice: String(choice || "deny") }); return true; },
    stop: function (id) { if (jobs[id] && !jobs[id].over) put(id, "stop", {}); return true; },
    wait: function (id) { return jobs[id] && jobs[id].done; }
  };
}

module.exports = { createLocal: createLocal };
