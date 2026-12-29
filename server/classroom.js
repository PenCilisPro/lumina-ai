/* ==========================================================================
   Lumina AI — Google Classroom, read-only (used by server/connectors.js).

   Google's own Classroom MCP server is a developer preview made for
   teachers, so these tools use the Classroom REST API instead. What they
   can see is what the signed-in person sees in Classroom: their classes,
   the classwork and its due dates, their own hand-ins and grades, the
   announcements and the materials. Nothing here can hand in, post or
   change anything: every scope below ends in .readonly.

   In the database a Classroom connection is an ordinary "mcp" row with URL
   as its address, so no migration is needed and every app that knows the
   catalog (web, desktop, iPhone) can connect it the usual way.
   ========================================================================== */
"use strict";

const URL_ = "https://classroom.googleapis.com/";
const API = URL_ + "v1/";
const SCOPE = "https://www.googleapis.com/auth/classroom.";
const SCOPES = ["openid", "email",
  SCOPE + "courses.readonly",
  SCOPE + "coursework.me.readonly",
  SCOPE + "announcements.readonly",
  SCOPE + "courseworkmaterials.readonly"
];
/* without these two there is nothing useful to read */
const NEEDED = [SCOPE + "courses.readonly", SCOPE + "coursework.me.readonly"];
const MAX_CLASSES = 25;
const DAY = 864e5;

const TZ = { type: "string", description: "The user's IANA time zone, for example Asia/Bangkok, if you know it" };
const CLASS = { type: "string", description: "A class id or part of a class name. Leave out for every class" };
const TOOLS = [
  { name: "classroom_classes", description: "List the user's active Google Classroom classes: id, name, section, room and link.",
    parameters: { type: "object", properties: {} } },
  { name: "classroom_work", description: "List Google Classroom assignments and questions with due date, points, the user's own status (to do, missing, handed in, returned) and grade. Use show to pick: due (still to do, soonest first), missing (past due and not handed in), done, graded, or all.",
    parameters: { type: "object", properties: {
      show: { type: "string", enum: ["due", "missing", "done", "graded", "all"] }, class: CLASS,
      days: { type: "integer", minimum: 1, maximum: 365, description: "For due: how many days ahead (default 14). For the others: how many days back (default 60)" },
      timezone: TZ } } },
  { name: "classroom_read", description: "Read one Google Classroom assignment in full: instructions, attached files and links, due date, and the user's hand-in and grade. Needs class_id and work_id from classroom_work.",
    parameters: { type: "object", properties: { class_id: { type: "string" }, work_id: { type: "string" }, timezone: TZ }, required: ["class_id", "work_id"] } },
  { name: "classroom_announcements", description: "Read what teachers posted in the user's Google Classroom classes, newest first.",
    parameters: { type: "object", properties: { class: CLASS, max: { type: "integer", minimum: 1, maximum: 30 }, timezone: TZ } } },
  { name: "classroom_materials", description: "List the materials teachers shared in Google Classroom (files, videos and links), newest first.",
    parameters: { type: "object", properties: { class: CLASS, max: { type: "integer", minimum: 1, maximum: 40 }, timezone: TZ } } }
];

/* What went wrong, in words the person can act on. */
function problem(status, body) {
  const e = (body && body.error) || {};
  const reason = JSON.stringify(e.details || e.errors || "") + " " + (e.message || "");
  if (status === 403 && /SERVICE_DISABLED|accessNotConfigured|has not been used|is disabled/i.test(reason)) {
    return "The Google Classroom API is off in the Google Cloud project this sign-in uses. Turn it on there (APIs & Services → Library → Google Classroom API), wait a few minutes and try again.";
  }
  if (status === 403 && /insufficient.*scope|SCOPE_INSUFFICIENT/i.test(reason)) return "Classroom wasn't allowed at the sign-in. Disconnect Google Classroom, connect it again and tick every box on Google's page.";
  if (status === 401) return "The Google Classroom sign-in has ended. Connect it again in the Marketplace.";
  if (status === 429) return "Google Classroom is getting too many requests. Try again in a minute.";
  return "Google Classroom answered " + status + (e.message ? ": " + String(e.message).slice(0, 200) : "") + ".";
}

async function get(token, path, query) {
  const u = new URL(API + path);
  Object.keys(query || {}).forEach(function (k) { if (query[k]) u.searchParams.set(k, query[k]); });
  const r = await fetch(u, { headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(function () { return null; });
  if (!r.ok) throw Object.assign(new Error(problem(r.status, j)), { status: r.status });
  return j || {};
}
async function list(token, path, key, query, pages) {
  let out = [], next = "";
  for (let i = 0; i < (pages || 1); i++) {
    const j = await get(token, path, Object.assign({ pageSize: 100, pageToken: next }, query));
    out = out.concat(j[key] || []);
    next = j.nextPageToken;
    if (!next) break;
  }
  return out;
}

function courses(token) { return list(token, "courses", "courses", { courseStates: "ACTIVE" }); }
async function pick(token, want) {
  const all = await courses(token);
  if (!all.length) throw new Error("There are no active classes on this Google account.");
  want = String(want || "").trim().toLowerCase();
  if (!want) return { all: all.length, some: all.slice(0, MAX_CLASSES) };
  const exact = all.filter(function (c) { return c.id === want || String(c.name).toLowerCase() === want; });
  const some = exact.length ? exact : all.filter(function (c) { return (c.name + " " + (c.section || "")).toLowerCase().indexOf(want) >= 0; });
  if (!some.length) throw new Error("No class matches “" + want + "”. The classes are: " + all.map(function (c) { return c.name; }).join(", "));
  return { all: some.length, some: some.slice(0, MAX_CLASSES) };
}
/* the same call in every class at once; a class that refuses doesn't stop the rest */
async function each(picked, fn) {
  const bad = [];
  const got = await Promise.all(picked.some.map(function (c) {
    return fn(c).catch(function (e) { bad.push({ name: c.name, e: e }); return []; });
  }));
  if (bad.length && bad.length === picked.some.length) throw bad[0].e;
  let note = bad.length ? "\n\nCouldn't read: " + bad.map(function (b) { return b.name; }).join(", ") + ". (" + bad[0].e.message + ")" : "";
  if (picked.all > picked.some.length) note += "\n\nOnly the first " + picked.some.length + " of " + picked.all + " classes were read. Name a class to see another.";
  return { rows: [].concat.apply([], got), note: note };
}

/* Classroom gives a due date and time in UTC; no time means the end of that day */
function dueAt(w) {
  const d = w.dueDate;
  if (!d || !d.year) return null;
  const t = w.dueTime;
  return new Date(Date.UTC(d.year, (d.month || 1) - 1, d.day || 1, t ? t.hours || 0 : 23, t ? t.minutes || 0 : 59));
}
function clock(tz) {
  let f;
  const o = { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  try { f = new Intl.DateTimeFormat("en-GB", Object.assign({ timeZone: tz || "UTC" }, o)); }
  catch (e) { tz = ""; f = new Intl.DateTimeFormat("en-GB", Object.assign({ timeZone: "UTC" }, o)); }
  return function (d) { return f.format(d instanceof Date ? d : new Date(d)) + " (" + (tz || "UTC") + ")"; };
}

function status(w, s, now) {
  if (!s) return "unknown";
  if (s.state === "TURNED_IN") return "handed in";
  if (s.state === "RETURNED") return "returned";
  const due = dueAt(w);
  return due && due < now ? "missing" : "to do";
}
function grade(w, s) {
  if (!s || typeof s.assignedGrade !== "number") return "";
  return s.assignedGrade + (w.maxPoints ? " / " + w.maxPoints : "");
}
function files(m) {
  return (m || []).map(function (x) {
    const f = (x.driveFile && x.driveFile.driveFile) || x.youtubeVideo || x.link || x.form || {};
    const kind = x.driveFile ? "file" : x.youtubeVideo ? "video" : x.form ? "form" : "link";
    return "- " + kind + ": " + (f.title || "(no title)") + (f.alternateLink || f.url || f.formUrl ? " " + (f.alternateLink || f.url || f.formUrl) : "") + (x.driveFile && f.id ? " (Drive id " + f.id + ")" : "");
  }).join("\n");
}

async function work(token, a, say, now) {
  const show = ["due", "missing", "done", "graded", "all"].indexOf(a.show) >= 0 ? a.show : "due";
  const days = Math.min(365, Math.max(1, parseInt(a.days, 10) || (show === "due" ? 14 : 60)));
  const got = await each(await pick(token, a.class), async function (c) {
    const both = await Promise.all([
      list(token, "courses/" + c.id + "/courseWork", "courseWork", {}, 2),
      list(token, "courses/" + c.id + "/courseWork/-/studentSubmissions", "studentSubmissions", { userId: "me" }, 4)
        .catch(function () { return []; })   /* a class the person teaches has none */
    ]);
    const mine = {};
    both[1].forEach(function (s) { mine[s.courseWorkId] = s; });
    return both[0].map(function (w) {
      const s = mine[w.id];
      return { c: c, w: w, s: s, st: status(w, s, now), due: dueAt(w), at: dueAt(w) || new Date(w.updateTime || w.creationTime || now) };
    });
  });
  const back = +now - days * DAY, ahead = +now + days * DAY;
  let rows = got.rows.filter(function (r) {
    if (show === "due") return (r.st === "to do" || (r.st === "unknown" && r.due && r.due >= now)) && (!r.due || r.due <= ahead);
    if (r.at < back) return false;
    if (show === "missing") return r.st === "missing";
    if (show === "done") return r.st === "handed in" || r.st === "returned";
    if (show === "graded") return !!grade(r.w, r.s);
    return true;
  });
  /* due: soonest first, things with no due date last; the others: newest first */
  rows.sort(show === "due" ? function (x, y) { return (x.due ? +x.due : Infinity) - (y.due ? +y.due : Infinity) || y.at - x.at; } : function (x, y) { return y.at - x.at; });
  const total = rows.length;
  rows = rows.slice(0, 40);
  if (!total) {
    return (show === "due" ? "Nothing is due in the next " + days + " days."
      : { missing: "Nothing is missing", done: "Nothing was handed in", graded: "There are no grades", all: "There is no classwork" }[show] + " in the last " + days + " days.") + got.note;
  }
  return "Now: " + say(now) + "\n\n" + rows.map(function (r) {
    const g = grade(r.w, r.s);
    return r.w.title + "\n  class: " + r.c.name + "\n  due: " + (r.due ? say(r.due) : "no due date") + "\n  status: " + r.st + (r.s && r.s.late ? ", late" : "") +
      (g ? "\n  grade: " + g : r.w.maxPoints ? "\n  points: " + r.w.maxPoints : "") + "\n  class_id: " + r.c.id + "  work_id: " + r.w.id + (r.w.alternateLink ? "\n  link: " + r.w.alternateLink : "");
  }).join("\n\n") + (total > rows.length ? "\n\n" + (total - rows.length) + " more not shown. Ask for one class or fewer days." : "") + got.note;
}

/* one of TOOLS, as text for the model */
async function call(token, name, a, opt) {
  a = a || {};
  const now = new Date((opt && opt.now) || Date.now());
  const say = clock(a.timezone || (opt && opt.tz));
  const max = function (d, hi) { const v = parseInt(a.max, 10); return v > 0 ? Math.min(v, hi) : d; };

  if (name === "classroom_classes") {
    const all = await courses(token);
    if (!all.length) return "There are no active classes on this Google account.";
    return all.map(function (c) {
      return c.name + "\n  id: " + c.id + (c.section ? "\n  section: " + c.section : "") + (c.room ? "\n  room: " + c.room : "") + (c.alternateLink ? "\n  link: " + c.alternateLink : "");
    }).join("\n\n");
  }
  if (name === "classroom_work") return work(token, a, say, now);
  if (name === "classroom_read") {
    const base = "courses/" + encodeURIComponent(a.class_id || "") + "/courseWork/" + encodeURIComponent(a.work_id || "");
    const got = await Promise.all([get(token, base), list(token, base + "/studentSubmissions", "studentSubmissions", { userId: "me" }).catch(function () { return []; })]);
    const w = got[0], s = got[1][0], due = dueAt(w);
    const mine = s && s.assignmentSubmission ? files(s.assignmentSubmission.attachments) : s && s.shortAnswerSubmission ? "- " + (s.shortAnswerSubmission.answer || "") : s && s.multipleChoiceSubmission ? "- " + (s.multipleChoiceSubmission.answer || "") : "";
    return w.title + "\ndue: " + (due ? say(due) : "no due date") + "\nstatus: " + status(w, s, now) + (s && s.late ? ", late" : "") +
      (grade(w, s) ? "\ngrade: " + grade(w, s) : w.maxPoints ? "\npoints: " + w.maxPoints : "") + (w.alternateLink ? "\nlink: " + w.alternateLink : "") +
      "\n\nInstructions:\n" + (w.description || "(none)") + (w.materials ? "\n\nAttached:\n" + files(w.materials) : "") + (mine ? "\n\nThe user's own work:\n" + mine : "");
  }
  if (name === "classroom_announcements" || name === "classroom_materials") {
    const news = name === "classroom_announcements";
    const got = await each(await pick(token, a.class), async function (c) {
      return (await list(token, "courses/" + c.id + (news ? "/announcements" : "/courseWorkMaterials"), news ? "announcements" : "courseWorkMaterial", { pageSize: 30 }))
        .map(function (x) { return { c: c, x: x, at: +new Date(x.creationTime || x.updateTime || 0) }; });
    });
    const rows = got.rows.sort(function (x, y) { return y.at - x.at; }).slice(0, max(news ? 10 : 20, news ? 30 : 40));
    if (!rows.length) return (news ? "No announcements." : "No materials.") + got.note;
    return rows.map(function (r) {
      const text = String(news ? r.x.text || "" : r.x.description || "");
      return (news ? "" : r.x.title + "\n") + "class: " + r.c.name + "\nposted: " + say(r.at) + (text ? "\n" + (text.length > 1500 ? text.slice(0, 1500) + "…" : text) : "") + (r.x.materials ? "\n" + files(r.x.materials) : "") + (r.x.alternateLink ? "\nlink: " + r.x.alternateLink : "");
    }).join("\n\n---\n\n") + got.note;
  }
  throw new Error("Unknown Classroom tool: " + name);
}

/* right after the sign-in: "" when it works, otherwise what to fix */
async function check(tok) {
  const granted = String(tok.scope || "").split(/\s+/);
  if (tok.scope && NEEDED.some(function (s) { return granted.indexOf(s) < 0; })) return "Google didn't let Lumina see your classes and classwork. Connect again and tick every box on Google's page.";
  try { await get(tok.access_token, "courses", { pageSize: 1 }); return ""; }
  catch (e) { return e.message; }
}

module.exports = { URL: URL_, SCOPES: SCOPES, TOOLS: TOOLS, call: call, check: check };
