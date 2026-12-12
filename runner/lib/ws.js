/* A small WebSocket server (RFC 6455) for the runner's live screen, so the
   runner keeps needing nothing but Node. Text and binary messages, ping,
   close, fragmented messages; frames are capped. Clients must mask their
   frames, as browsers do.                                              */
"use strict";

const crypto = require("crypto");
const { EventEmitter } = require("events");

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_MESSAGE = 4 * 1024 * 1024;

/* answer an "upgrade" request; returns a socket wrapper or null (and has
   already answered with an error) */
function accept(req, socket, head, opts) {
  opts = opts || {};
  const key = req.headers["sec-websocket-key"];
  if (String(req.headers.upgrade || "").toLowerCase() !== "websocket" || !key || req.headers["sec-websocket-version"] !== "13") {
    reject(socket, 400, "Bad Request");
    return null;
  }
  const acceptKey = crypto.createHash("sha1").update(key + GUID).digest("base64");
  const offered = String(req.headers["sec-websocket-protocol"] || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
  const proto = (opts.protocols || []).filter(function (p) { return offered.indexOf(p) >= 0; })[0];
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acceptKey + "\r\n" +
    (proto ? "Sec-WebSocket-Protocol: " + proto + "\r\n" : "") + "\r\n");
  socket.setNoDelay(true);
  const ws = new Socket(socket, opts.maxMessage || MAX_MESSAGE);
  if (head && head.length) ws._data(head);
  return ws;
}

function reject(socket, status, text, body) {
  try {
    const b = body ? JSON.stringify(body) : "";
    socket.end("HTTP/1.1 " + status + " " + text + "\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: " + Buffer.byteLength(b) + "\r\n\r\n" + b);
  } catch (e) { /* closed */ }
  socket.destroy();
}

class Socket extends EventEmitter {
  constructor(sock, maxMessage) {
    super();
    this.sock = sock;
    this.max = maxMessage;
    this.buf = Buffer.alloc(0);
    this.frags = null;
    this.fragOp = 0;
    this.open = true;
    const self = this;
    sock.on("data", function (d) { self._data(d); });
    sock.on("drain", function () { self.emit("drain"); });
    sock.on("close", function () { self._closed(1006, ""); });
    sock.on("error", function () { self._closed(1006, ""); });
  }

  get bufferedAmount() { return this.sock.writableLength; }

  _data(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.open) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const op = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (b.length < 10) return;
        const hi = b.readUInt32BE(2);
        if (hi !== 0) return this.close(1009, "Too big");
        len = b.readUInt32BE(6); off = 10;
      }
      if (!masked) return this.close(1002, "Frames from the client must be masked");
      if (len > this.max) return this.close(1009, "Too big");
      if (b.length < off + 4 + len) return;
      const mask = b.subarray(off, off + 4);
      const payload = Buffer.from(b.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = b.subarray(off + 4 + len);
      this._frame(fin, op, payload);
    }
  }

  _frame(fin, op, payload) {
    if (op === 0x8) {
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
      this.close(code === 1005 ? 1000 : code, "");
      return;
    }
    if (op === 0x9) { this._send(0xA, payload); return; }
    if (op === 0xA) { this.emit("pong"); return; }
    if (op === 0x1 || op === 0x2) {
      if (this.frags) return this.close(1002, "Unexpected new message");
      if (fin) return this._message(op, payload);
      this.frags = [payload]; this.fragOp = op; this.fragLen = payload.length;
      return;
    }
    if (op === 0x0) {
      if (!this.frags) return this.close(1002, "Unexpected continuation");
      this.frags.push(payload);
      this.fragLen += payload.length;
      if (this.fragLen > this.max) return this.close(1009, "Too big");
      if (fin) { const all = Buffer.concat(this.frags); const o = this.fragOp; this.frags = null; this._message(o, all); }
      return;
    }
    this.close(1002, "Unknown opcode");
  }

  _message(op, payload) {
    this.emit("message", op === 0x1 ? payload.toString("utf8") : payload, op === 0x2);
  }

  _send(op, data) {
    if (!this.open) return false;
    const len = data.length;
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
    head[0] = 0x80 | op;
    this.sock.write(head);
    return this.sock.write(data);
  }

  /* returns false when the network is backed up: wait for "drain" */
  send(data) {
    if (typeof data === "string") return this._send(0x1, Buffer.from(data, "utf8"));
    return this._send(0x2, Buffer.isBuffer(data) ? data : Buffer.from(data));
  }

  sendJSON(obj) { return this.send(JSON.stringify(obj)); }

  ping() { return this._send(0x9, Buffer.alloc(0)); }

  close(code, reason) {
    if (!this.open) return;
    const r = Buffer.from(String(reason || "").slice(0, 120), "utf8");
    const p = Buffer.alloc(2 + r.length);
    p.writeUInt16BE(code || 1000, 0);
    r.copy(p, 2);
    try { this._send(0x8, p); } catch (e) { /* closed */ }
    this.open = false;
    try { this.sock.end(); } catch (e) { /* closed */ }
    const s = this.sock;
    setTimeout(function () { s.destroy(); }, 2000).unref();
    this._closed(code || 1000, reason || "");
  }

  _closed(code, reason) {
    if (this._done) return;
    this._done = true;
    this.open = false;
    this.emit("close", code, reason);
  }
}

module.exports = { accept: accept, reject: reject };
