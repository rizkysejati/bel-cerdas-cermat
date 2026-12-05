'use strict';
// WebSocket server mini (RFC 6455) tanpa library luar.
// Cukup untuk pesan teks kecil (JSON). Dipakai agar tidak perlu "npm install".
const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 64 * 1024;

class Conn extends EventEmitter {
  constructor(socket, head) {
    super();
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.frag = [];
    this.fragOp = 0;
    this.closed = false;
    socket.setNoDelay(true); // kirim langsung, jangan ditunda (penting untuk bel)
    socket.on('data', (d) => this._data(d));
    socket.on('close', () => this._end());
    socket.on('error', () => this._end());
    if (head && head.length) this._data(head);
  }

  _end() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }

  _data(d) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const op = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        if (b.readUInt32BE(2) !== 0) return this.close();
        len = b.readUInt32BE(6);
        off = 10;
      }
      if (!masked || len > MAX_PAYLOAD) return this.close();
      if (b.length < off + 4 + len) return;
      const mask = b.subarray(off, off + 4);
      const payload = Buffer.from(b.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = b.subarray(off + 4 + len);
      this._frame(fin, op, payload);
      if (this.closed) return;
    }
  }

  _frame(fin, op, p) {
    if (op === 0x8) return this.close();            // close
    if (op === 0x9) return this._write(0xa, p);     // ping -> pong
    if (op === 0xa) return;                         // pong
    if (op === 0x1 || op === 0x2) { this.fragOp = op; this.frag = [p]; }
    else if (op === 0x0) this.frag.push(p);
    else return;
    if (fin) {
      const m = Buffer.concat(this.frag);
      this.frag = [];
      if (this.fragOp === 0x1) this.emit('message', m.toString('utf8'));
    }
  }

  _write(op, payload) {
    if (this.closed || this.socket.destroyed) return;
    const n = payload.length;
    let header;
    if (n < 126) header = Buffer.from([0x80 | op, n]);
    else if (n < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | op; header[1] = 126; header.writeUInt16BE(n, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | op; header[1] = 127; header.writeUInt32BE(n, 6); }
    this.socket.write(Buffer.concat([header, payload]));
  }

  send(text) { this._write(0x1, Buffer.from(text, 'utf8')); }

  close() {
    if (this.closed) return;
    try { this._write(0x8, Buffer.alloc(0)); this.socket.end(); } catch (e) { /* abaikan */ }
    setTimeout(() => { try { this.socket.destroy(); } catch (e) { /* abaikan */ } }, 500);
  }
}

// Pasang ke http.Server: koneksi ke alamat `pathname` di-upgrade jadi WebSocket.
function attach(server, pathname, onConnection) {
  server.on('upgrade', (req, socket, head) => {
    const url = (req.url || '').split('?')[0];
    const key = req.headers['sec-websocket-key'];
    if (url !== pathname || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
      socket.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
    );
    onConnection(new Conn(socket, head), req);
  });
}

module.exports = { attach };
