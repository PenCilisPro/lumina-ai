/* The viewer for your VM's screen (served by the runner at /desktop).
   Opened by the Lumina apps with #s=<viewer session>. Shows the screen
   through noVNC, read-only until you press Take control, and draws
   Lumina's own cursor where Lumina is about to click or type. */
import RFB from "/novnc/core/rfb.js";
import KeyTable from "/novnc/core/input/keysym.js";
import keysyms from "/novnc/core/input/keysymdef.js";

const $ = (id) => document.getElementById(id);
const els = {
  stage: $("stage"), screen: $("screen"), dot: $("dot"), text: $("stateText"), take: $("take"), kbd: $("kbd"),
  lumi: $("lumi"), tag: $("lumiTag"), ripple: $("ripple"), note: $("note"), keys: $("keys")
};

/* the session id: from the address once, then kept for reloads of this tab */
let session = "";
const m = /[#&]s=([A-Za-z0-9_-]{20,64})/.exec(location.hash);
if (m) {
  session = m[1];
  try { sessionStorage.setItem("lumina.desktop.s", session); } catch (e) { /* private mode */ }
  history.replaceState(null, "", location.pathname);
} else {
  try { session = sessionStorage.getItem("lumina.desktop.s") || ""; } catch (e) { session = ""; }
}

const wsBase = location.origin.replace(/^http/, "ws");
let rfb = null;
let mode = "watch";            /* or "control" */
let heldElsewhere = false;     /* someone (another screen of yours) has control */
let agentTimer = null;
let lastPoint = null;

function setState(kind, text) {
  els.dot.className = "dot " + kind;
  els.text.textContent = text;
}

function note(text, ms) {
  els.note.textContent = text;
  els.note.hidden = !text;
  clearTimeout(note.t);
  if (text && ms) note.t = setTimeout(() => { els.note.hidden = true; }, ms);
}

function idleText() {
  if (mode === "control") return "You have control. Lumina waits until you hand it back.";
  if (heldElsewhere) return "You have control on another screen";
  return "Watching your VM";
}

function refreshBar() {
  const you = mode === "control";
  els.stage.classList.toggle("you", you);
  els.take.textContent = you ? "Hand back" : "Take control";
  els.take.classList.toggle("handback", you);
  els.take.disabled = !rfb;
  els.kbd.hidden = !you;
  if (!agentTimer) setState(you ? "you" : "live", idleText());
  if (you) hideLumi();
}

function connect(nextMode) {
  if (rfb) { const old = rfb; rfb = null; try { old.disconnect(); } catch (e) { /* gone */ } }
  mode = nextMode;
  setState("", mode === "control" ? "Taking control…" : "Connecting to your VM…");
  els.take.disabled = true;
  const url = wsBase + "/v1/desktop/vnc?s=" + encodeURIComponent(session) + "&mode=" + mode;
  const r = new RFB(els.screen, url, { shared: true, wsProtocols: ["binary"] });
  r.viewOnly = mode !== "control";
  r.scaleViewport = true;
  r.resizeSession = false;
  r.qualityLevel = 8;            /* crisper text than the default 6 */
  r.compressionLevel = 2;
  r.background = "#0b0b10";
  r.focusOnClick = mode === "control";
  r.addEventListener("connect", () => { if (rfb === r) refreshBar(); });
  r.addEventListener("disconnect", (e) => {
    if (rfb !== r) return;          /* we closed it ourselves to switch modes */
    rfb = null;
    if (mode === "control") {
      /* taken on another screen, or the link dropped: watch again */
      note(heldElsewhere ? "You took control on another screen." : "Lost control of the screen. Watching again.", 5000);
      setTimeout(() => connect("watch"), 600);
      return;
    }
    setState("err", e.detail && e.detail.clean ? "The screen closed" : "Can't reach your VM's screen");
    note("Reconnecting…");
    setTimeout(() => { note(""); connect("watch"); }, 3000);
  });
  rfb = r;
}

/* ---------------- Lumina's cursor ---------------- */

function toPage(x, y) {
  const c = els.screen.querySelector("canvas");
  if (!c || !c.width) return null;
  const r = c.getBoundingClientRect();
  const s = els.stage.getBoundingClientRect();
  return { x: r.left - s.left + x * r.width / c.width, y: r.top - s.top + y * r.height / c.height };
}

function showLumi(label, x, y, click) {
  if (mode === "control") return;
  if (x != null) lastPoint = { x, y };
  els.tag.textContent = label;
  const p = lastPoint ? toPage(lastPoint.x, lastPoint.y) : null;
  if (p) els.lumi.style.transform = "translate(" + (p.x - 4) + "px," + (p.y - 3) + "px)";
  els.lumi.classList.add("on");
  if (click && p) {
    els.ripple.style.left = p.x + "px";
    els.ripple.style.top = p.y + "px";
    els.ripple.classList.remove("go");
    void els.ripple.offsetWidth;
    setTimeout(() => els.ripple.classList.add("go"), 320);   /* when the glide lands */
  }
}
function hideLumi() { els.lumi.classList.remove("on"); }

const VERB = {
  click: "Clicking", double_click: "Double-clicking", right_click: "Right-clicking", move: "Moving",
  scroll: "Scrolling", type: "Typing", key: "Pressing", screenshot: "Looking", cursor_position: "Looking"
};

function onAgent(ev) {
  let label = VERB[ev.action] || "Working";
  if (ev.action === "type" && ev.text) label += " “" + ev.text.slice(0, 28) + (ev.text.length > 28 ? "…" : "") + "”";
  if (ev.action === "key" && ev.keys) label += " " + ev.keys;
  setState("busy", "Lumina is " + label.charAt(0).toLowerCase() + label.slice(1));
  showLumi(label, ev.x, ev.y, /click/.test(ev.action));
  clearTimeout(agentTimer);
  agentTimer = setTimeout(() => { agentTimer = null; refreshBar(); }, 8000);
}

function events() {
  const w = new WebSocket(wsBase + "/v1/desktop/events?s=" + encodeURIComponent(session));
  w.onmessage = (e) => {
    let ev;
    try { ev = JSON.parse(e.data); } catch (err) { return; }
    if (ev.type === "agent") onAgent(ev);
    else if (ev.type === "agent-done") {
      clearTimeout(agentTimer);
      agentTimer = setTimeout(() => { agentTimer = null; refreshBar(); els.tag.textContent = "Lumina"; }, 2500);
    } else if (ev.type === "control") {
      heldElsewhere = ev.held && mode !== "control";
      if (!agentTimer) refreshBar();
    }
  };
  w.onclose = (e) => {
    if (e.code === 4004) { setState("err", "Your workspace was reset"); return; }
    setTimeout(events, 4000);
  };
}

/* ---------------- buttons ---------------- */

els.take.addEventListener("click", () => {
  if (mode === "control") { connect("watch"); note("Handed back. Lumina can use the screen again.", 3500); }
  else { connect("control"); note("You have control. Lumina waits until you hand it back.", 4000); }
});

/* phones: a hidden text box brings up the keyboard; its letters go to the VM */
function keysym(ch) {
  const cp = ch.codePointAt(0);
  return keysyms.lookup(cp);
}
els.kbd.addEventListener("click", () => { els.keys.value = ""; els.keys.focus(); });
els.keys.addEventListener("input", (e) => {
  if (!rfb || mode !== "control") return;
  const t = e.data != null ? e.data : els.keys.value;
  for (const ch of Array.from(t || "")) {
    if (ch === "\n") rfb.sendKey(KeyTable.XK_Return, "Enter");
    else rfb.sendKey(keysym(ch));
  }
  els.keys.value = "";
});
els.keys.addEventListener("keydown", (e) => {
  if (!rfb || mode !== "control") return;
  const special = { Backspace: KeyTable.XK_BackSpace, Enter: KeyTable.XK_Return, Tab: KeyTable.XK_Tab, Escape: KeyTable.XK_Escape,
    ArrowLeft: KeyTable.XK_Left, ArrowRight: KeyTable.XK_Right, ArrowUp: KeyTable.XK_Up, ArrowDown: KeyTable.XK_Down };
  if (special[e.key]) { e.preventDefault(); rfb.sendKey(special[e.key], e.code); }
});

window.addEventListener("resize", () => { if (els.lumi.classList.contains("on")) showLumi(els.tag.textContent); });

if (!session) {
  setState("err", "Open your VM's screen from Lumina");
  note("This page needs a link from the Lumina app.");
} else {
  connect("watch");
  events();
}
