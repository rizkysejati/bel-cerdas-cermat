'use strict';
/**
 * BEL CERDAS CERMAT - server (Tahap 1)
 * - Server HTTP untuk file statis + WebSocket (ditulis sendiri, tanpa library,
 *   jadi TIDAK perlu "npm install" dan aman dipakai tanpa internet).
 * - Server adalah penentu pemenang: siapa pesan "press"-nya tiba lebih dulu di server.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = process.env.STATE_FILE || path.join(DATA_DIR, 'state.json');
const MAX_TEAMS = 6;
const MIN_TEAMS = 3;
const CLIENT_TIMEOUT_MS = 12000; // klien yang diam selama ini dianggap putus
const TAKEN_GRACE_MS = 8000;     // HP lama dianggap masih hidup jika bersuara <= waktu ini
const MAX_MESSAGE_BYTES = 64 * 1024;

/* ------------------------------------------------------------------ */
/* STATE (disimpan otomatis ke data/state.json)                        */
/* ------------------------------------------------------------------ */
const DEFAULT_TEAMS = [
  { id: 'A', name: 'Regu A', color: '#ff8fab' },
  { id: 'B', name: 'Regu B', color: '#6ec6ff' },
  { id: 'C', name: 'Regu C', color: '#ffd166' },
  { id: 'D', name: 'Regu D', color: '#7ee0a3' },
  { id: 'E', name: 'Regu E', color: '#b79cff' },
  { id: 'F', name: 'Regu F', color: '#ffab76' },
];

function defaultState() {
  return {
    version: 1,
    teamCount: MIN_TEAMS,
    teams: DEFAULT_TEAMS.map((t) => ({ ...t })),
    open: false,        // bel dibuka?
    winner: null,       // id regu pemenang ('A'...) atau null
    winnerTime: null,   // waktu server (ms epoch) saat pemenang ditentukan
    reactionMs: null,   // selisih waktu dari bel dibuka sampai ditekan
    openedAt: null,
    roundId: 1,         // naik 1 setiap RESET
  };
}

function loadState() {
  const s = defaultState();
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (Number.isInteger(raw.teamCount)) s.teamCount = Math.min(MAX_TEAMS, Math.max(MIN_TEAMS, raw.teamCount));
    if (Array.isArray(raw.teams)) {
      raw.teams.forEach((t) => {
        const d = s.teams.find((x) => x.id === (t && t.id));
        if (!d) return;
        if (typeof t.name === 'string' && t.name.trim()) d.name = t.name.trim().slice(0, 30);
        if (typeof t.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(t.color)) d.color = t.color;
      });
    }
    if (Number.isInteger(raw.roundId) && raw.roundId > 0) s.roundId = raw.roundId;
    s.open = raw.open === true;
    if (typeof raw.winner === 'string' && s.teams.slice(0, s.teamCount).some((t) => t.id === raw.winner)) {
      s.winner = raw.winner;
      s.winnerTime = Number(raw.winnerTime) || null;
      s.reactionMs = Number.isFinite(raw.reactionMs) ? raw.reactionMs : null;
      s.open = false;
    }
    if (s.open) s.openedAt = Date.now();
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('! data/state.json tidak terbaca, memakai pengaturan bawaan:', e.message);
  }
  return s;
}

let state = loadState();
let saveTimer = null;

function saveNow() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) {
    console.error('! Gagal menyimpan state:', e.message);
  }
}
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveNow(); }, 200);
}

const activeTeams = () => state.teams.slice(0, state.teamCount);

/* ------------------------------------------------------------------ */
/* WEBSOCKET MINIMAL (RFC 6455)                                        */
/* ------------------------------------------------------------------ */
class WSConn {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.alive = true;
    this.frags = [];
    this.fragSize = 0;
    this.fragOpcode = 0;
    this.onmessage = null;
    this.onclose = null;
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 10000);
    socket.on('data', (d) => this._onData(d));
    socket.on('close', () => this._closed());
    socket.on('error', () => {});
  }

  _onData(chunk) {
    if (!this.alive) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.alive) {
      const f = this._parseFrame();
      if (!f) break;
      this._handleFrame(f);
    }
  }

  _parseFrame() {
    const b = this.buf;
    if (b.length < 2) return null;
    const fin = !!(b[0] & 0x80);
    const opcode = b[0] & 0x0f;
    const masked = !!(b[1] & 0x80);
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) {
      if (b.length < 4) return null;
      len = b.readUInt16BE(2);
      off = 4;
    } else if (len === 127) {
      if (b.length < 10) return null;
      if (b.readUInt32BE(2) !== 0) { this.close(1009); return null; }
      len = b.readUInt32BE(6);
      off = 10;
    }
    if (len > MAX_MESSAGE_BYTES) { this.close(1009); return null; }
    if (!masked) { this.close(1002); return null; } // klien wajib mask
    if (b.length < off + 4 + len) return null;
    const mask = b.subarray(off, off + 4);
    off += 4;
    const payload = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) payload[i] = b[off + i] ^ mask[i & 3];
    this.buf = b.subarray(off + len);
    return { fin, opcode, payload };
  }

  _handleFrame({ fin, opcode, payload }) {
    if (opcode === 0x8) return this.close(1000);               // close
    if (opcode === 0x9) return this._frame(0xA, payload);      // ping -> pong
    if (opcode === 0xA) return;                                // pong
    if (opcode === 0x1 || opcode === 0x2) {                    // text / binary
      this.frags = [payload];
      this.fragSize = payload.length;
      this.fragOpcode = opcode;
    } else if (opcode === 0x0) {                               // lanjutan
      this.frags.push(payload);
      this.fragSize += payload.length;
      if (this.fragSize > MAX_MESSAGE_BYTES) return this.close(1009);
    } else {
      return this.close(1002);
    }
    if (fin) {
      const msg = Buffer.concat(this.frags);
      this.frags = [];
      this.fragSize = 0;
      if (this.fragOpcode === 0x1 && this.onmessage) this.onmessage(msg.toString('utf8'));
    }
  }

  _frame(opcode, payload) {
    if (!this.alive || !this.socket.writable) return;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x80 | opcode, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode; header[1] = 126; header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode; header[1] = 127; header.writeUInt32BE(0, 2); header.writeUInt32BE(len, 6);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  send(text) { this._frame(0x1, Buffer.from(text, 'utf8')); }

  close(code = 1000) {
    if (!this.alive) return;
    const p = Buffer.alloc(2);
    p.writeUInt16BE(code, 0);
    this._frame(0x8, p);
    this.alive = false;
    this.buf = Buffer.alloc(0);
    try { this.socket.end(); } catch (e) { /* abaikan */ }
    setTimeout(() => { try { this.socket.destroy(); } catch (e) { /* abaikan */ } }, 1000).unref();
    this._closed();
  }

  _closed() {
    this.alive = false;
    if (this.onclose) { const cb = this.onclose; this.onclose = null; cb(); }
  }
}

/* ------------------------------------------------------------------ */
/* LOGIKA BEL                                                          */
/* ------------------------------------------------------------------ */
const clients = new Set();
const holders = new Map(); // id regu -> client (satu HP satu regu)

function send(client, obj) {
  try { client.ws.send(JSON.stringify(obj)); } catch (e) { /* abaikan */ }
}
function broadcast(obj) {
  const text = JSON.stringify(obj);
  for (const c of clients) { try { c.ws.send(text); } catch (e) { /* abaikan */ } }
}
function stateMsg() {
  return {
    type: 'state',
    roundId: state.roundId,
    open: state.open,
    winner: state.winner,
    winnerTime: state.winnerTime,
    reactionMs: state.reactionMs,
    teamCount: state.teamCount,
    teams: activeTeams().map((t) => ({ id: t.id, name: t.name, color: t.color, connected: holders.has(t.id) })),
    serverTime: Date.now(),
  };
}
function broadcastState() { broadcast(stateMsg()); }
function changed() { scheduleSave(); broadcastState(); }

function handleConnection(ws) {
  const client = { ws, role: null, team: null, deviceId: '', lastSeen: Date.now() };
  clients.add(client);

  ws.onmessage = (text) => {
    client.lastSeen = Date.now();
    let msg;
    try { msg = JSON.parse(text); } catch (e) { return; }
    if (!msg || typeof msg.type !== 'string') return;
    handleMessage(client, msg);
  };
  ws.onclose = () => {
    clients.delete(client);
    if (client.role === 'team' && holders.get(client.team) === client) {
      holders.delete(client.team);
      broadcastState();
    }
  };
}

function handleMessage(client, msg) {
  switch (msg.type) {
    case 'ping':
      send(client, { type: 'pong', t: msg.t, serverTime: Date.now() });
      return;

    case 'join':
      return handleJoin(client, msg);

    case 'press': {
      if (client.role !== 'team') return;
      const team = activeTeams().find((t) => t.id === client.team);
      if (!team) return;
      // Diproses sesuai urutan tiba (FIFO): penekan pertama menang, sisanya diabaikan.
      if (state.winner) { send(client, { type: 'ignored', reason: 'locked' }); return; }
      if (!state.open) { send(client, { type: 'ignored', reason: 'closed' }); return; }
      const now = Date.now();
      state.winner = team.id;
      state.winnerTime = now;
      state.reactionMs = state.openedAt ? now - state.openedAt : null;
      state.open = false; // regu lain langsung terkunci
      console.log(`[${new Date(now).toLocaleTimeString()}] PEMENANG: ${team.name}` + (state.reactionMs != null ? ` (${state.reactionMs} ms setelah bel dibuka)` : ''));
      broadcast({ type: 'winner', team: team.id, name: team.name, color: team.color, serverTime: now, reactionMs: state.reactionMs, roundId: state.roundId });
      changed();
      return;
    }

    case 'reset':
    case 'lock':
    case 'unlock': {
      if (client.role !== 'juri') return; // hanya juri (PIN menyusul di Tahap 2)
      if (msg.type === 'reset') {
        state.winner = null; state.winnerTime = null; state.reactionMs = null;
        state.open = false; state.openedAt = null;
        state.roundId += 1;
        broadcast({ type: 'reset', roundId: state.roundId });
        console.log('RESET ronde ->', state.roundId);
      } else if (msg.type === 'lock') {
        state.open = false; state.openedAt = null;
        console.log('Bel DITUTUP');
      } else {
        if (state.winner) return;       // sudah ada pemenang: reset dulu
        if (!state.open) state.openedAt = Date.now();
        state.open = true;
        console.log('Bel DIBUKA');
      }
      changed();
      return;
    }
    default:
      return;
  }
}

function handleJoin(client, msg) {
  if (msg.role === 'juri') {
    client.role = 'juri';
    send(client, { type: 'joined', role: 'juri' });
    send(client, stateMsg());
    return;
  }
  if (msg.role !== 'team') return;

  const id = String(msg.team || '').toUpperCase().slice(0, 1);
  const team = activeTeams().find((t) => t.id === id);
  if (!team) {
    send(client, { type: 'joinError', code: 'noteam', message: `Regu "${id || '?'}" tidak ada.` });
    return;
  }
  const deviceId = String(msg.deviceId || '').slice(0, 64);
  const holder = holders.get(id);
  if (holder && holder !== client) {
    const sameDevice = deviceId && holder.deviceId === deviceId;
    const holderAlive = Date.now() - holder.lastSeen < TAKEN_GRACE_MS;
    if (!sameDevice && holderAlive && !msg.force) {
      send(client, { type: 'joinError', code: 'taken', message: `${team.name} sudah dipakai HP lain.` });
      return;
    }
    // ambil alih: HP lama dikeluarkan
    holders.delete(id);
    holder.role = null;
    send(holder, { type: 'kicked', message: `${team.name} dibuka di perangkat lain.` });
    holder.ws.close(4001);
  }
  client.role = 'team';
  client.team = id;
  client.deviceId = deviceId;
  holders.set(id, client);
  send(client, { type: 'joined', role: 'team', team: id });
  send(client, stateMsg());
  broadcastState();
}

// Buang klien yang sudah lama diam (HP mati/keluar WiFi)
setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (now - c.lastSeen > CLIENT_TIMEOUT_MS) c.ws.close(1001);
  }
}, 3000).unref();

/* ------------------------------------------------------------------ */
/* HTTP + FILE STATIS                                                  */
/* ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};

function getLocalIPs() {
  const out = [];
  const rank = (a) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : a.startsWith('169.254.') ? 9 : 5);
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if ((i.family === 'IPv4' || i.family === 4) && !i.internal) out.push({ name, address: i.address });
    }
  }
  return out.sort((a, b) => rank(a.address) - rank(b.address));
}

function sendFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 - Halaman tidak ditemukan'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); res.end('Bad request'); return; }

  if (p === '/api/info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ port: PORT, ips: getLocalIPs(), teams: activeTeams().map((t) => ({ id: t.id, name: t.name, color: t.color })) }));
    return;
  }
  if (/^\/regu\/[A-Za-z]\/?$/.test(p)) return sendFile(res, path.join(PUBLIC_DIR, 'team.html'));
  if (/^\/juri\/?$/.test(p)) return sendFile(res, path.join(PUBLIC_DIR, 'juri.html'));
  if (p === '/') p = '/index.html';

  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  sendFile(res, file);
});

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
server.on('upgrade', (req, socket, head) => {
  const key = req.headers['sec-websocket-key'];
  if (req.url.split('?')[0] !== '/ws' || String(req.headers.upgrade).toLowerCase() !== 'websocket' || !key) {
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const ws = new WSConn(socket);
  handleConnection(ws);
  if (head && head.length) ws._onData(head);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n! Port ${PORT} sudah dipakai program lain. Tutup program itu, atau jalankan dengan port lain:\n    PORT=3001 node server.js   (Windows PowerShell: $env:PORT=3001; node server.js)\n`);
  } else {
    console.error('! Server error:', e.message);
  }
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIPs();
  const line = '='.repeat(56);
  console.log('\n' + line);
  console.log('  BEL CERDAS CERMAT - server berjalan');
  console.log(line);
  if (ips.length === 0) {
    console.log('  ! Alamat IP jaringan tidak ditemukan.');
    console.log('    Nyalakan WiFi / hotspot dulu, lalu jalankan ulang server.');
    console.log(`  Untuk tes di laptop ini saja: http://localhost:${PORT}/`);
  } else {
    console.log('  Buka alamat ini dari HP / laptop lain (satu WiFi):');
    ips.forEach((i, n) => {
      const base = `http://${i.address}:${PORT}`;
      console.log(`\n  ${n === 0 ? '>>' : '  '} ${base}/   (${i.name})`);
      if (n === 0) {
        console.log(`     Panel juri : ${base}/juri`);
        activeTeams().forEach((t) => console.log(`     ${t.name.padEnd(10)} : ${base}/regu/${t.id}`));
      }
    });
  }
  console.log('\n  Tekan Ctrl+C untuk menghentikan server.');
  console.log(line + '\n');
});

function shutdown() { saveNow(); process.exit(0); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
