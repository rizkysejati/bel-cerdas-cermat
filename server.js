'use strict';
/**
 * BEL CERDAS CERMAT - server (Tahap 3)
 * - Server HTTP untuk file statis + WebSocket (ditulis sendiri, tanpa library,
 *   jadi TIDAK perlu "npm install" dan aman dipakai tanpa internet).
 * - Server adalah penentu pemenang: siapa pesan "press"-nya tiba lebih dulu di server.
 * - Tahap 2: PIN (config.json), operator, izin juri, layar penonton, false start, logo.
 * - Tahap 3: skor, babak & soal, timer, riwayat + CSV, undo, paket suara, /skor.
 *
 * TITIK SAMBUNG ARDUINO (disiapkan, BELUM dikerjakan) - lihat README bagian "Rencana Arduino":
 *   Jembatan serial (skrip kecil di laptop) nanti membuka WebSocket ke /ws lalu mengirim
 *     {type:'join', role:'bridge', pin:'<bridgePin>'}   <- peran 'bridge' belum ada di server
 *     {type:'press', team:'A', source:'hardware'}      <- tombol fisik masuk sebagai regu
 *   Server tinggal menambah peran 'bridge' di handleJoin() dan mengizinkan 'press' dari peran itu.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const STATE_FILE = process.env.STATE_FILE || path.join(__dirname, 'data', 'state.json');
const DATA_DIR = path.dirname(STATE_FILE);
const LOG_FILE = path.join(DATA_DIR, 'log.json');
const CONFIG_FILE = process.env.CONFIG_FILE || path.join(__dirname, 'config.json');
const MAX_TEAMS = 6;
const MIN_TEAMS = 3;
const CLIENT_TIMEOUT_MS = 12000;   // klien yang diam selama ini dianggap putus
const TAKEN_GRACE_MS = 8000;       // HP lama dianggap masih hidup jika bersuara <= waktu ini
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_LOGO_BYTES = 1.5 * 1024 * 1024;
const SESSION_MS = 12 * 60 * 60 * 1000; // login berlaku 12 jam
const MAX_PIN_FAILS = 5;
const PIN_LOCK_MS = 30 * 1000;
const MAX_LOG = 3000;
const MAX_UNDO = 30;

/* ------------------------------------------------------------------ */
/* KONFIGURASI PIN (config.json)                                       */
/* ------------------------------------------------------------------ */
const DEFAULT_CONFIG = { operatorPin: '1234', juriPin: '5678' };

function loadConfig() {
  const cfg = { ...DEFAULT_CONFIG };
  let created = false;
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    for (const k of ['operatorPin', 'juriPin']) {
      if (raw[k] === undefined) continue;
      const v = String(raw[k]);
      if (/^[A-Za-z0-9]{4,12}$/.test(v)) cfg[k] = v;
      else console.warn(`! ${k} di config.json tidak valid (harus 4-12 huruf/angka). Memakai PIN bawaan.`);
    }
  } catch (e) {
    if (e.code === 'ENOENT') {
      try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n'); created = true; } catch (err) { /* abaikan */ }
    } else {
      console.warn('! config.json tidak terbaca (format salah?). Memakai PIN bawaan.');
    }
  }
  return { cfg, created };
}
const loaded = loadConfig();
const config = loaded.cfg;
const configCreated = loaded.created;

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
const THEMES = ['pastel', 'laut', 'hutan', 'senja', 'permen'];
const VIEWS = ['skor', 'pemenang', 'timer', 'gabungan'];
const PERM_KEYS = ['bukaTutup', 'reset', 'skor', 'timer', 'soal', 'benarSalah', 'riwayat'];
const DEFAULT_PERMS = { bukaTutup: true, reset: true, skor: true, timer: true, soal: true, benarSalah: true, riwayat: false };
const LOGO_EXT = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const BABAK = ['penyisihan', 'semifinal', 'final'];
const BABAK_LABEL = { penyisihan: 'Penyisihan', semifinal: 'Semifinal', final: 'Final' };
const SOUND_PACKS = ['buzzer', 'bel', 'sirine'];
const RULE_KEYS = ['correct', 'wrong', 'stealCorrect', 'stealWrong'];
const DEFAULT_RULES = { correct: 10, wrong: 5, stealCorrect: 15, stealWrong: 5 }; // besar poin (salah = dikurangi)
const TIMER_STATES = ['idle', 'running', 'paused', 'finished'];

function defaultState() {
  return {
    version: 3,
    eventName: 'Lomba Cerdas Cermat',
    theme: 'pastel',
    teamCount: MIN_TEAMS,
    teams: DEFAULT_TEAMS.map((t) => ({ ...t })),
    permissions: { ...DEFAULT_PERMS },
    falseStart: false,   // menekan sebelum bel dibuka = terkunci pada ronde itu
    lockTeams: true,     // HP regu yang sedang aktif tidak bisa direbut HP lain
    testMode: false,
    soundPack: 'buzzer', // suara pemenang: buzzer (mp3) | bel | sirine
    autoTimer: false,    // timer mulai otomatis setelah ada pemenang bel
    screens: {},         // {"1":"skor","2":"timer"} tampilan tiap layar penonton
    logoFile: null,      // 'png' | 'jpg' | 'webp'
    logoVer: 0,
    babak: 'penyisihan',
    soal: 1,
    rules: { ...DEFAULT_RULES },
    timer: { seconds: 30, state: 'idle', endsAt: null, remainingMs: 30000 },
    open: false,         // bel dibuka?
    winner: null,        // id regu pemenang atau null
    winnerTime: null,
    reactionMs: null,
    openedAt: null,
    falsed: [],          // regu yang salah start pada ronde ini
    scores: Object.fromEntries(DEFAULT_TEAMS.map((t) => [t.id, 0])),
    roundId: 1,
  };
}

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function loadState() {
  const s = defaultState();
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (typeof raw.eventName === 'string' && raw.eventName.trim()) s.eventName = raw.eventName.trim().slice(0, 60);
    if (THEMES.includes(raw.theme)) s.theme = raw.theme;
    if (Number.isInteger(raw.teamCount)) s.teamCount = Math.min(MAX_TEAMS, Math.max(MIN_TEAMS, raw.teamCount));
    if (Array.isArray(raw.teams)) {
      raw.teams.forEach((t) => {
        const d = s.teams.find((x) => x.id === (t && t.id));
        if (!d) return;
        if (typeof t.name === 'string' && t.name.trim()) d.name = t.name.trim().slice(0, 30);
        if (typeof t.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(t.color)) d.color = t.color;
      });
    }
    if (raw.permissions && typeof raw.permissions === 'object') {
      PERM_KEYS.forEach((k) => { if (typeof raw.permissions[k] === 'boolean') s.permissions[k] = raw.permissions[k]; });
    }
    if ((raw.version || 1) < 3) { // data Tahap 2: fitur skor/timer/soal baru ada di Tahap 3, aktifkan untuk juri
      ['skor', 'timer', 'soal', 'benarSalah'].forEach((k) => { s.permissions[k] = true; });
    }
    s.falseStart = raw.falseStart === true;
    s.lockTeams = raw.lockTeams !== false;
    s.testMode = raw.testMode === true;
    s.autoTimer = raw.autoTimer === true;
    if (SOUND_PACKS.includes(raw.soundPack)) s.soundPack = raw.soundPack;
    if (BABAK.includes(raw.babak)) s.babak = raw.babak;
    if (isInt(raw.soal, 1, 999)) s.soal = raw.soal;
    if (raw.rules && typeof raw.rules === 'object') {
      RULE_KEYS.forEach((k) => { if (isInt(raw.rules[k], 0, 1000)) s.rules[k] = raw.rules[k]; });
    }
    if (raw.timer && typeof raw.timer === 'object') {
      const t = raw.timer;
      if (isInt(t.seconds, 5, 3600)) s.timer.seconds = t.seconds;
      s.timer.remainingMs = s.timer.seconds * 1000;
      if (TIMER_STATES.includes(t.state)) {
        s.timer.state = t.state;
        if (t.state === 'running') {
          if (Number(t.endsAt) > Date.now()) s.timer.endsAt = Number(t.endsAt);
          else { s.timer.state = 'finished'; s.timer.remainingMs = 0; }
        } else if (t.state === 'paused') {
          s.timer.remainingMs = Math.max(0, Number(t.remainingMs) || 0);
        } else if (t.state === 'finished') {
          s.timer.remainingMs = 0;
        }
      }
    }
    if (raw.screens && typeof raw.screens === 'object') {
      Object.entries(raw.screens).forEach(([k, v]) => { if (/^[1-9]$/.test(k) && VIEWS.includes(v)) s.screens[k] = v; });
    }
    if (LOGO_EXT[raw.logoFile] && fs.existsSync(path.join(DATA_DIR, 'logo.' + raw.logoFile))) {
      s.logoFile = raw.logoFile;
      s.logoVer = Number(raw.logoVer) || 1;
    }
    if (raw.scores && typeof raw.scores === 'object') {
      DEFAULT_TEAMS.forEach((t) => { if (Number.isFinite(raw.scores[t.id])) s.scores[t.id] = Math.trunc(raw.scores[t.id]); });
    }
    if (Number.isInteger(raw.roundId) && raw.roundId > 0) s.roundId = raw.roundId;
    s.open = raw.open === true;
    const active = s.teams.slice(0, s.teamCount).map((t) => t.id);
    if (Array.isArray(raw.falsed)) s.falsed = raw.falsed.filter((id) => active.includes(id));
    if (typeof raw.winner === 'string' && active.includes(raw.winner)) {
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
    fs.mkdirSync(DATA_DIR, { recursive: true });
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
const teamName = (id) => { const t = state.teams.find((x) => x.id === id); return t ? t.name : id; };
const signed = (n) => (n > 0 ? '+' + n : String(n));

/* ------------------------------------------------------------------ */
/* RIWAYAT (data/log.json)                                             */
/* ------------------------------------------------------------------ */
let logEntries = [];
let logSeq = 0;
let logTimer = null;

try {
  const raw = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8'));
  if (Array.isArray(raw)) {
    logEntries = raw.filter((e) => e && Number.isFinite(e.t) && typeof e.action === 'string').slice(-MAX_LOG);
    logSeq = logEntries.reduce((m, e) => Math.max(m, Number(e.n) || 0), 0);
  }
} catch (e) { /* belum ada riwayat */ }

function saveLogNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = LOG_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(logEntries));
    fs.renameSync(tmp, LOG_FILE);
  } catch (e) {
    console.error('! Gagal menyimpan riwayat:', e.message);
  }
}
function scheduleLogSave() {
  if (logTimer) return;
  logTimer = setTimeout(() => { logTimer = null; saveLogNow(); }, 500);
}

function addLog(action, actor, detail) {
  const entry = {
    n: ++logSeq, t: Date.now(), babak: state.babak, soal: state.soal,
    action, actor: actor || 'Sistem', detail: detail || '',
  };
  logEntries.push(entry);
  if (logEntries.length > MAX_LOG) logEntries.splice(0, logEntries.length - MAX_LOG);
  scheduleLogSave();
  for (const c of clients) {
    if ((c.role === 'juri' || c.role === 'operator') && can(c, 'riwayat')) send(c, { type: 'logAdd', entry });
  }
}

function actorOf(client) {
  if (!client) return 'Sistem';
  if (client.role === 'operator') return 'Operator';
  if (client.role === 'juri') return 'Juri';
  if (client.role === 'team') return teamName(client.team);
  return 'Sistem';
}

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
/* LOGIN PIN                                                           */
/* ------------------------------------------------------------------ */
const sessions = new Map();  // token -> { role, exp }
const authFails = new Map(); // ip -> { n, until }

function checkPin(role, pin) {
  const expected = role === 'operator' ? config.operatorPin : config.juriPin;
  const a = Buffer.from(String(pin == null ? '' : pin).slice(0, 64));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function getSession(token) {
  if (typeof token !== 'string') return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (s.exp < Date.now()) { sessions.delete(token); return null; }
  return s;
}

/* ------------------------------------------------------------------ */
/* TIMER (server yang memegang waktu; klien hanya menampilkan)         */
/* ------------------------------------------------------------------ */
let timerHandle = null;

function armTimer() {
  clearTimeout(timerHandle);
  timerHandle = null;
  const t = state.timer;
  if (t.state === 'running') {
    timerHandle = setTimeout(finishTimer, Math.max(0, t.endsAt - Date.now()) + 15);
  }
}
function finishTimer() {
  const t = state.timer;
  if (t.state !== 'running') return;
  t.state = 'finished'; t.remainingMs = 0; t.endsAt = null;
  timerHandle = null;
  console.log('Timer habis');
  broadcast({ type: 'timerEnd' });
  addLog('timer_habis', 'Sistem', 'Waktu habis');
  changed();
}
function timerStart(seconds, actor) {
  const t = state.timer;
  if (isInt(seconds, 5, 3600)) t.seconds = seconds;
  t.state = 'running';
  t.remainingMs = t.seconds * 1000;
  t.endsAt = Date.now() + t.remainingMs;
  armTimer();
  addLog('timer_mulai', actor, t.seconds + ' detik');
}
function timerReset() {
  const t = state.timer;
  clearTimeout(timerHandle);
  timerHandle = null;
  t.state = 'idle'; t.endsAt = null; t.remainingMs = t.seconds * 1000;
}
armTimer(); // lanjutkan timer yang sedang berjalan saat server dinyalakan ulang

/* ------------------------------------------------------------------ */
/* UNDO (urungkan aksi terakhir)                                       */
/* ------------------------------------------------------------------ */
const undoStack = [];

function snapshot() {
  return {
    scores: { ...state.scores }, babak: state.babak, soal: state.soal,
    winner: state.winner, winnerTime: state.winnerTime, reactionMs: state.reactionMs,
    open: state.open, openedAt: state.openedAt, falsed: [...state.falsed], roundId: state.roundId,
  };
}
function pushUndo(label, perm, resetTimerOnUndo) {
  undoStack.push({ label, perm, resetTimerOnUndo: !!resetTimerOnUndo, snap: snapshot() });
  if (undoStack.length > MAX_UNDO) undoStack.shift();
}
function restore(snap) {
  state.scores = { ...snap.scores };
  state.babak = snap.babak; state.soal = snap.soal;
  state.winner = snap.winner; state.winnerTime = snap.winnerTime; state.reactionMs = snap.reactionMs;
  state.open = snap.open; state.openedAt = snap.openedAt; state.falsed = [...snap.falsed];
  state.roundId = snap.roundId;
}

/* ------------------------------------------------------------------ */
/* LOGIKA BEL                                                          */
/* ------------------------------------------------------------------ */
const clients = new Set();
const holders = new Map(); // id regu -> client (satu HP satu regu)
const bannedDevices = new Map(); // deviceId -> waktu blokir berakhir (HP yang dilepas operator)
const BAN_MS = 10 * 60 * 1000;

function send(client, obj) {
  try { client.ws.send(JSON.stringify(obj)); } catch (e) { /* abaikan */ }
}
function broadcast(obj) {
  const text = JSON.stringify(obj);
  for (const c of clients) { try { c.ws.send(text); } catch (e) { /* abaikan */ } }
}
function onlineInfo() {
  let juri = 0, penonton = 0;
  const layar = new Set();
  for (const c of clients) {
    if (c.role === 'juri') juri += 1;
    if (c.role === 'penonton') penonton += 1;
    if (c.role === 'layar') layar.add(c.screen);
  }
  return { juri, penonton, layar: [...layar].sort() };
}
function stateMsg() {
  const top = undoStack[undoStack.length - 1];
  const t = state.timer;
  return {
    type: 'state',
    roundId: state.roundId,
    eventName: state.eventName,
    theme: state.theme,
    logo: state.logoFile ? '/logo?v=' + state.logoVer : null,
    open: state.open,
    winner: state.winner,
    winnerTime: state.winnerTime,
    reactionMs: state.reactionMs,
    falsed: state.falsed,
    falseStart: state.falseStart,
    lockTeams: state.lockTeams,
    testMode: state.testMode,
    soundPack: state.soundPack,
    autoTimer: state.autoTimer,
    permissions: state.permissions,
    screens: state.screens,
    scores: state.scores,
    rules: state.rules,
    babak: state.babak,
    soal: state.soal,
    timer: { seconds: t.seconds, state: t.state, endsAt: t.endsAt, remainingMs: t.remainingMs },
    undo: top ? { label: top.label, perm: top.perm } : null,
    teamCount: state.teamCount,
    teams: activeTeams().map((x) => ({ id: x.id, name: x.name, color: x.color, connected: holders.has(x.id) })),
    teamsAll: state.teams.map((x) => ({ id: x.id, name: x.name, color: x.color })), // untuk form operator
    online: onlineInfo(),
    serverTime: Date.now(),
  };
}
function broadcastState() { broadcast(stateMsg()); }
function changed() { scheduleSave(); broadcastState(); }

const can = (c, perm) => c.role === 'operator' || (c.role === 'juri' && state.permissions[perm] === true);

function clearRound() {
  state.winner = null; state.winnerTime = null; state.reactionMs = null;
  state.open = false; state.openedAt = null;
  state.falsed = [];
  state.roundId += 1;
  timerReset();
}

function handleConnection(ws) {
  const client = { ws, role: null, team: null, screen: null, deviceId: '', lastSeen: Date.now() };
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
    } else if (client.role === 'juri' || client.role === 'layar' || client.role === 'penonton') {
      broadcastState();
    }
  };
}

const SCORE_KINDS = {
  correct:      { sign: 1,  action: 'benar',         text: 'Benar' },
  wrong:        { sign: -1, action: 'salah',         text: 'Salah' },
  stealCorrect: { sign: 1,  action: 'rebutan_benar', text: 'Rebutan benar' },
  stealWrong:   { sign: -1, action: 'rebutan_salah', text: 'Rebutan salah' },
};

function handleMessage(client, msg) {
  switch (msg.type) {
    case 'ping':
      send(client, { type: 'pong', t: msg.t, serverTime: Date.now() });
      return;
    case 'auth': return handleAuth(client, msg);
    case 'join': return handleJoin(client, msg);

    case 'press': {
      if (client.role !== 'team') return;
      const team = activeTeams().find((t) => t.id === client.team);
      if (!team) return;
      // Diproses sesuai urutan tiba (FIFO): penekan pertama menang, sisanya diabaikan.
      if (state.winner) { send(client, { type: 'ignored', reason: 'locked' }); return; }
      if (state.falsed.includes(team.id)) { send(client, { type: 'ignored', reason: 'falsed' }); return; }
      if (!state.open) {
        if (state.falseStart && !state.testMode) { // salah start: terkunci sampai ronde di-reset
          state.falsed.push(team.id);
          console.log(`SALAH START: ${team.name}`);
          addLog('salah_start', team.name, 'menekan sebelum bel dibuka');
          send(client, { type: 'ignored', reason: 'falsestart' });
          broadcast({ type: 'falseStart', team: team.id, name: team.name });
          changed();
          return;
        }
        send(client, { type: 'ignored', reason: 'closed' });
        return;
      }
      const now = Date.now();
      pushUndo('Pemenang ' + team.name, 'reset', true);
      state.winner = team.id;
      state.winnerTime = now;
      state.reactionMs = state.openedAt ? now - state.openedAt : null;
      state.open = false; // regu lain langsung terkunci
      console.log(`[${new Date(now).toLocaleTimeString()}] PEMENANG: ${team.name}` + (state.reactionMs != null ? ` (${state.reactionMs} ms setelah bel dibuka)` : '') + (state.testMode ? ' [MODE TES]' : ''));
      addLog('menang', team.name, (state.reactionMs != null ? state.reactionMs + ' ms setelah bel dibuka' : 'penekan tercepat') + (state.testMode ? ' [mode tes]' : ''));
      broadcast({ type: 'winner', team: team.id, name: team.name, color: team.color, serverTime: now, reactionMs: state.reactionMs, roundId: state.roundId, test: state.testMode });
      if (state.autoTimer) timerStart(undefined, 'Sistem');
      changed();
      return;
    }

    case 'reset':
      if (!can(client, 'reset')) return denied(client, 'reset');
      pushUndo('Reset ronde', 'reset');
      clearRound();
      addLog('reset', actorOf(client), 'ronde ' + state.roundId);
      broadcast({ type: 'reset', roundId: state.roundId });
      console.log('RESET ronde ->', state.roundId);
      changed();
      return;

    case 'lock':
      if (!can(client, 'bukaTutup')) return denied(client, 'bukaTutup');
      if (!state.open) return;
      pushUndo('Tutup bel', 'bukaTutup');
      state.open = false; state.openedAt = null;
      addLog('bel_tutup', actorOf(client), '');
      console.log('Bel DITUTUP');
      changed();
      return;

    case 'unlock':
      if (!can(client, 'bukaTutup')) return denied(client, 'bukaTutup');
      if (state.winner || state.open) return; // sudah ada pemenang: reset dulu
      pushUndo('Buka bel', 'bukaTutup');
      state.openedAt = Date.now();
      state.open = true;
      addLog('bel_buka', actorOf(client), '');
      console.log('Bel DIBUKA');
      changed();
      return;

    /* ---------- skor ---------- */
    case 'score': { // tombol cepat: benar / salah / rebutan
      if (!can(client, 'benarSalah')) return denied(client, 'benarSalah');
      const team = activeTeams().find((t) => t.id === msg.team);
      const kind = SCORE_KINDS[msg.kind];
      if (!team || !kind) return;
      const delta = kind.sign * state.rules[msg.kind];
      pushUndo(`${kind.text} ${team.name} (${signed(delta)})`, 'benarSalah');
      state.scores[team.id] += delta;
      addLog(kind.action, actorOf(client), `${team.name} ${signed(delta)} → skor ${state.scores[team.id]}`);
      changed();
      return;
    }
    case 'adjustScore': { // tambah/kurang manual
      if (!can(client, 'skor')) return denied(client, 'skor');
      const team = activeTeams().find((t) => t.id === msg.team);
      const delta = Number(msg.delta);
      if (!team || !isInt(delta, -1000, 1000) || delta === 0) return;
      pushUndo(`Skor ${team.name} (${signed(delta)})`, 'skor');
      state.scores[team.id] += delta;
      addLog('skor', actorOf(client), `${team.name} ${signed(delta)} (manual) → skor ${state.scores[team.id]}`);
      changed();
      return;
    }
    case 'setScore': { // isi skor langsung
      if (!can(client, 'skor')) return denied(client, 'skor');
      const team = activeTeams().find((t) => t.id === msg.team);
      const value = Number(msg.value);
      if (!team || !isInt(value, -99999, 99999)) return;
      pushUndo(`Skor ${team.name} jadi ${value}`, 'skor');
      state.scores[team.id] = value;
      addLog('skor', actorOf(client), `${team.name} diatur jadi ${value}`);
      changed();
      return;
    }

    /* ---------- babak & soal ---------- */
    case 'setRound': {
      if (!can(client, 'soal')) return denied(client, 'soal');
      let did = '';
      const prev = snapshot();
      let nextSoal = state.soal;
      if (isInt(Number(msg.soalDelta), -999, 999) && msg.soalDelta !== undefined) nextSoal = state.soal + Number(msg.soalDelta);
      if (msg.soal !== undefined) nextSoal = Number(msg.soal);
      nextSoal = Math.min(999, Math.max(1, Math.trunc(nextSoal) || 1));
      const nextBabak = client.role === 'operator' && BABAK.includes(msg.babak) ? msg.babak : state.babak;
      if (nextSoal === state.soal && nextBabak === state.babak) return;
      undoStack.push({ label: 'Ganti soal/babak', perm: 'soal', resetTimerOnUndo: false, snap: prev });
      if (undoStack.length > MAX_UNDO) undoStack.shift();
      if (nextBabak !== state.babak) { state.babak = nextBabak; did += 'Babak ' + BABAK_LABEL[nextBabak] + '. '; }
      if (nextSoal !== state.soal) { state.soal = nextSoal; did += 'Soal ' + nextSoal + '.'; }
      addLog('soal', actorOf(client), did.trim());
      changed();
      return;
    }

    /* ---------- timer ---------- */
    case 'startTimer': {
      if (!can(client, 'timer')) return denied(client, 'timer');
      const t = state.timer;
      if (t.state === 'paused' && msg.seconds === undefined) { // lanjutkan
        t.state = 'running'; t.endsAt = Date.now() + t.remainingMs; armTimer();
        addLog('timer_lanjut', actorOf(client), '');
      } else if (t.state === 'running' && msg.seconds === undefined) {
        return;
      } else {
        timerStart(Number(msg.seconds), actorOf(client));
      }
      changed();
      return;
    }
    case 'pauseTimer': {
      if (!can(client, 'timer')) return denied(client, 'timer');
      const t = state.timer;
      if (t.state !== 'running') return;
      t.remainingMs = Math.max(0, t.endsAt - Date.now());
      t.state = 'paused'; t.endsAt = null;
      armTimer();
      addLog('timer_jeda', actorOf(client), Math.ceil(t.remainingMs / 1000) + ' detik tersisa');
      changed();
      return;
    }
    case 'resetTimer': {
      if (!can(client, 'timer')) return denied(client, 'timer');
      timerReset();
      addLog('timer_ulang', actorOf(client), '');
      changed();
      return;
    }

    /* ---------- urungkan ---------- */
    case 'undo': {
      const top = undoStack[undoStack.length - 1];
      if (!top) return;
      if (!can(client, top.perm)) return denied(client, top.perm);
      undoStack.pop();
      restore(top.snap);
      if (top.resetTimerOnUndo) timerReset();
      addLog('undo', actorOf(client), top.label);
      console.log('UNDO:', top.label);
      for (const c of clients) if (c.role === 'juri' || c.role === 'operator') send(c, { type: 'undone', label: top.label });
      changed();
      return;
    }

    /* ---------- riwayat ---------- */
    case 'getLog':
      if (client.role !== 'juri' && client.role !== 'operator') return;
      if (!can(client, 'riwayat')) return denied(client, 'riwayat');
      send(client, { type: 'log', entries: logEntries.slice(-500) });
      return;

    default:
      if (client.role === 'operator') return handleOperator(client, msg);
  }
}

function denied(client, perm) {
  if (client.role === 'juri') send(client, { type: 'denied', perm });
}

/* ---------- perintah khusus operator ---------- */
function handleOperator(client, msg) {
  switch (msg.type) {
    case 'setEvent': {
      if (typeof msg.name === 'string' && msg.name.trim()) state.eventName = msg.name.trim().slice(0, 60);
      if (THEMES.includes(msg.theme)) state.theme = msg.theme;
      changed();
      return;
    }
    case 'setTeams': {
      const count = Number(msg.count);
      if (Number.isInteger(count) && count >= MIN_TEAMS && count <= MAX_TEAMS) state.teamCount = count;
      if (Array.isArray(msg.teams)) {
        msg.teams.forEach((t) => {
          const d = state.teams.find((x) => x.id === (t && t.id));
          if (!d) return;
          if (typeof t.name === 'string' && t.name.trim()) d.name = t.name.trim().slice(0, 30);
          if (typeof t.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(t.color)) d.color = t.color;
        });
      }
      const active = activeTeams().map((t) => t.id);
      state.falsed = state.falsed.filter((id) => active.includes(id));
      if (state.winner && !active.includes(state.winner)) { state.winner = null; state.winnerTime = null; state.reactionMs = null; }
      for (const [id, holder] of [...holders]) { // HP regu yang dinonaktifkan dikeluarkan
        if (active.includes(id)) continue;
        holders.delete(id);
        holder.role = null;
        send(holder, { type: 'kicked', reason: 'disabled', message: 'Regu ini dinonaktifkan oleh operator.' });
        holder.ws.close(4002);
      }
      console.log(`Regu diubah: ${state.teamCount} regu aktif`);
      addLog('pengaturan', 'Operator', `${state.teamCount} regu aktif`);
      changed();
      return;
    }
    case 'setPermissions': {
      if (msg.permissions && typeof msg.permissions === 'object') {
        PERM_KEYS.forEach((k) => { if (typeof msg.permissions[k] === 'boolean') state.permissions[k] = msg.permissions[k]; });
      }
      addLog('pengaturan', 'Operator', 'izin juri diubah');
      changed();
      return;
    }
    case 'releaseTeam': {
      const id = String(msg.team || '').toUpperCase().slice(0, 1);
      const holder = holders.get(id);
      const team = state.teams.find((t) => t.id === id);
      if (!holder || !team) return;
      holders.delete(id);
      holder.role = null;
      let note = team.name;
      if (msg.ban === true && holder.deviceId) { bannedDevices.set(holder.deviceId, Date.now() + BAN_MS); note += ' (HP diblokir 10 menit)'; }
      send(holder, { type: 'kicked', reason: 'released', message: 'HP ini dikeluarkan dari regu oleh operator.' });
      holder.ws.close(4002);
      addLog('lepas_hp', 'Operator', note);
      console.log('HP ' + note + ' dilepas operator');
      changed();
      return;
    }
    case 'setSettings': {
      const notes = [];
      if (typeof msg.lockTeams === 'boolean') { state.lockTeams = msg.lockTeams; notes.push('kunci regu ' + (msg.lockTeams ? 'aktif' : 'mati')); }
      if (typeof msg.falseStart === 'boolean') { state.falseStart = msg.falseStart; notes.push('false start ' + (msg.falseStart ? 'aktif' : 'mati')); }
      if (typeof msg.testMode === 'boolean') { state.testMode = msg.testMode; notes.push('mode tes ' + (msg.testMode ? 'aktif' : 'mati')); }
      if (typeof msg.autoTimer === 'boolean') { state.autoTimer = msg.autoTimer; notes.push('timer otomatis ' + (msg.autoTimer ? 'aktif' : 'mati')); }
      if (SOUND_PACKS.includes(msg.soundPack)) { state.soundPack = msg.soundPack; notes.push('suara ' + msg.soundPack); }
      if (isInt(Number(msg.timerSeconds), 5, 3600) && msg.timerSeconds !== undefined) {
        state.timer.seconds = Number(msg.timerSeconds);
        if (state.timer.state === 'idle') state.timer.remainingMs = state.timer.seconds * 1000;
        notes.push('durasi timer ' + state.timer.seconds + ' detik');
      }
      if (notes.length) { console.log('Pengaturan: ' + notes.join(', ')); addLog('pengaturan', 'Operator', notes.join(', ')); }
      changed();
      return;
    }
    case 'setRules': {
      if (!msg.rules || typeof msg.rules !== 'object') return;
      const notes = [];
      RULE_KEYS.forEach((k) => {
        const v = Number(msg.rules[k]);
        if (msg.rules[k] !== undefined && isInt(v, 0, 1000)) { state.rules[k] = v; notes.push(`${k}=${v}`); }
      });
      if (notes.length) addLog('pengaturan', 'Operator', 'aturan skor: ' + notes.join(', '));
      changed();
      return;
    }
    case 'resetScores': {
      pushUndo('Reset semua skor', 'skor');
      DEFAULT_TEAMS.forEach((t) => { state.scores[t.id] = 0; });
      addLog('reset_skor', 'Operator', 'semua skor jadi 0');
      changed();
      return;
    }
    case 'setScreenView': {
      const id = String(msg.screen);
      if (/^[1-9]$/.test(id) && VIEWS.includes(msg.view)) { state.screens[id] = msg.view; changed(); }
      return;
    }
    case 'resetAll': {
      pushUndo('Reset semua', 'reset', true);
      clearRound();
      DEFAULT_TEAMS.forEach((t) => { state.scores[t.id] = 0; });
      state.soal = 1;
      addLog('reset_semua', 'Operator', 'ronde, skor, dan soal dikembalikan');
      broadcast({ type: 'reset', roundId: state.roundId });
      console.log('RESET SEMUA oleh operator');
      changed();
      return;
    }
    default:
  }
}

/* ---------- login & bergabung ---------- */
function handleAuth(client, msg) {
  const role = msg.role === 'operator' ? 'operator' : msg.role === 'juri' ? 'juri' : null;
  if (!role) return;
  const ip = client.ws.socket.remoteAddress || '?';
  const now = Date.now();
  const rec = authFails.get(ip) || { n: 0, until: 0 };
  if (rec.until > now) {
    send(client, { type: 'authError', code: 'locked', seconds: Math.ceil((rec.until - now) / 1000) });
    return;
  }
  if (!checkPin(role, msg.pin)) {
    rec.n += 1;
    if (rec.n >= MAX_PIN_FAILS) { rec.until = now + PIN_LOCK_MS; rec.n = 0; }
    authFails.set(ip, rec);
    console.log(`! PIN ${role} salah dari ${ip}`);
    if (rec.until > now) send(client, { type: 'authError', code: 'locked', seconds: Math.ceil(PIN_LOCK_MS / 1000) });
    else send(client, { type: 'authError', code: 'wrongpin', left: MAX_PIN_FAILS - rec.n });
    return;
  }
  authFails.delete(ip);
  const token = crypto.randomBytes(18).toString('hex');
  sessions.set(token, { role, exp: now + SESSION_MS });
  client.role = role;
  console.log(`Login ${role} berhasil dari ${ip}`);
  send(client, { type: 'authOk', role, token });
  send(client, { type: 'joined', role });
  send(client, stateMsg());
  broadcastState();
}

function handleJoin(client, msg) {
  if (msg.role === 'layar') {
    client.role = 'layar';
    client.screen = /^[1-9]$/.test(String(msg.screen)) ? String(msg.screen) : '1';
    send(client, { type: 'joined', role: 'layar', screen: client.screen });
    send(client, stateMsg());
    broadcastState();
    return;
  }
  if (msg.role === 'penonton') { // /skor di HP penonton (hanya melihat)
    client.role = 'penonton';
    send(client, { type: 'joined', role: 'penonton' });
    send(client, stateMsg());
    broadcastState();
    return;
  }

  if (msg.role === 'juri' || msg.role === 'operator') {
    const sess = getSession(msg.token);
    if (!sess || (msg.role === 'operator' && sess.role !== 'operator')) {
      send(client, { type: 'authError', code: 'badtoken' });
      return;
    }
    client.role = msg.role === 'operator' ? 'operator' : sess.role; // operator boleh membuka panel juri
    send(client, { type: 'joined', role: client.role });
    send(client, stateMsg());
    broadcastState();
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
  const banUntil = deviceId ? bannedDevices.get(deviceId) : 0;
  if (banUntil && banUntil > Date.now()) {
    send(client, { type: 'joinError', code: 'banned', message: 'HP ini dikeluarkan oleh operator. Hubungi operator.' });
    return;
  }
  const holder = holders.get(id);
  if (holder && holder !== client) {
    const sameDevice = deviceId && holder.deviceId === deviceId;
    const holderAlive = Date.now() - holder.lastSeen < TAKEN_GRACE_MS;
    if (!sameDevice && holderAlive && state.lockTeams) {
      send(client, { type: 'joinError', code: 'locked', message: `${team.name} sedang dipakai HP lain. Minta operator melepaskannya kalau ini HP regu Anda.` });
      return;
    }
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

// Buang klien yang sudah lama diam (HP mati/keluar WiFi) dan sesi yang kedaluwarsa
setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (now - c.lastSeen > CLIENT_TIMEOUT_MS) c.ws.close(1001);
  }
  for (const [t, s] of sessions) if (s.exp < now) sessions.delete(t);
}, 3000).unref();

/* ------------------------------------------------------------------ */
/* HTTP + FILE STATIS + EKSPOR CSV                                     */
/* ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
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

function sendFile(res, file, extraType) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 - Halaman tidak ditemukan'); return; }
    res.writeHead(200, {
      'Content-Type': extraType || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(file).pipe(res);
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
function removeLogoFiles() {
  Object.keys(LOGO_EXT).forEach((ext) => { try { fs.unlinkSync(path.join(DATA_DIR, 'logo.' + ext)); } catch (e) { /* abaikan */ } });
}

// Unggah / hapus logo (hanya operator yang sudah login)
function handleLogoApi(req, res) {
  const sess = getSession(req.headers['x-token']);
  if (!sess || sess.role !== 'operator') return json(res, 401, { ok: false, error: 'Harus login sebagai operator.' });

  if (req.method === 'DELETE') {
    removeLogoFiles();
    state.logoFile = null;
    changed();
    return json(res, 200, { ok: true });
  }
  if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Metode tidak didukung.' });

  const chunks = [];
  let size = 0;
  let tooBig = false;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_LOGO_BYTES) { tooBig = true; req.destroy(); return; }
    chunks.push(c);
  });
  req.on('close', () => { if (tooBig && !res.writableEnded) json(res, 413, { ok: false, error: 'Gambar terlalu besar (maks 1,5 MB).' }); });
  req.on('end', () => {
    if (tooBig) return;
    const buf = Buffer.concat(chunks);
    const ext = sniffImage(buf);
    if (!ext) return json(res, 400, { ok: false, error: 'Format harus PNG, JPG, atau WEBP.' });
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      removeLogoFiles();
      fs.writeFileSync(path.join(DATA_DIR, 'logo.' + ext), buf);
    } catch (e) {
      return json(res, 500, { ok: false, error: 'Gagal menyimpan logo.' });
    }
    state.logoFile = ext;
    state.logoVer = Date.now();
    changed();
    return json(res, 200, { ok: true });
  });
}

/* ---- CSV (pemisah titik koma + BOM supaya langsung rapi di Excel Indonesia) ---- */
const SEP = ';';
function csvCell(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // cegah rumus berbahaya di Excel
  if (/[";\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
const csvRow = (cells) => cells.map(csvCell).join(SEP);
const pad = (n, l = 2) => String(n).padStart(l, '0');
function fmtTime(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}
const ACTION_LABEL = {
  bel_buka: 'Bel dibuka', bel_tutup: 'Bel ditutup', reset: 'Reset ronde', menang: 'Pemenang bel', salah_start: 'Salah start',
  benar: 'Jawaban benar', salah: 'Jawaban salah', rebutan_benar: 'Rebutan benar', rebutan_salah: 'Rebutan salah',
  skor: 'Ubah skor', reset_skor: 'Reset skor', reset_semua: 'Reset semua', soal: 'Ganti soal/babak',
  timer_mulai: 'Timer mulai', timer_lanjut: 'Timer lanjut', timer_jeda: 'Timer jeda', timer_ulang: 'Timer diulang', timer_habis: 'Timer habis',
  pengaturan: 'Pengaturan', undo: 'Urungkan', lepas_hp: 'HP regu dilepas',
};
function logCsv() {
  const rows = [csvRow(['No', 'Waktu', 'Babak', 'Soal', 'Aksi', 'Pelaku', 'Detail'])];
  logEntries.forEach((e, i) => rows.push(csvRow([i + 1, fmtTime(e.t), BABAK_LABEL[e.babak] || e.babak, e.soal, ACTION_LABEL[e.action] || e.action, e.actor, e.detail])));
  return '﻿' + rows.join('\r\n') + '\r\n';
}
function scoreCsv() {
  const rows = [csvRow(['Peringkat', 'Regu', 'Skor', 'Acara', 'Babak', 'Soal terakhir'])];
  const sorted = activeTeams().map((t) => ({ name: t.name, score: state.scores[t.id] || 0 })).sort((a, b) => b.score - a.score);
  sorted.forEach((t, i) => rows.push(csvRow([i + 1, t.name, t.score, state.eventName, BABAK_LABEL[state.babak], state.soal])));
  return '﻿' + rows.join('\r\n') + '\r\n';
}
function handleCsv(req, res, kind) {
  const sess = getSession(req.headers['x-token']);
  const ok = sess && (sess.role === 'operator' || (sess.role === 'juri' && state.permissions.riwayat));
  if (!ok) return json(res, 401, { ok: false, error: 'Tidak diizinkan.' });
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(kind === 'log' ? logCsv() : scoreCsv());
}

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); res.end('Bad request'); return; }

  if (p === '/api/info') {
    return json(res, 200, {
      port: PORT, ips: getLocalIPs(),
      eventName: state.eventName, theme: state.theme,
      logo: state.logoFile ? '/logo?v=' + state.logoVer : null,
      teams: activeTeams().map((t) => ({ id: t.id, name: t.name, color: t.color })),
    });
  }
  if (p === '/api/logo') return handleLogoApi(req, res);
  if (p === '/api/riwayat.csv') return handleCsv(req, res, 'log');
  if (p === '/api/skor.csv') return handleCsv(req, res, 'skor');
  if (p === '/logo') {
    if (!state.logoFile) { res.writeHead(404); res.end('Belum ada logo'); return; }
    return sendFile(res, path.join(DATA_DIR, 'logo.' + state.logoFile), LOGO_EXT[state.logoFile]);
  }
  if (/^\/regu\/[A-Za-z]\/?$/.test(p)) return sendFile(res, path.join(PUBLIC_DIR, 'team.html'));
  if (/^\/juri\/?$/.test(p)) return sendFile(res, path.join(PUBLIC_DIR, 'juri.html'));
  if (/^\/operator\/?$/.test(p)) return sendFile(res, path.join(PUBLIC_DIR, 'operator.html'));
  if (/^\/skor\/?$/.test(p)) return sendFile(res, path.join(PUBLIC_DIR, 'skor.html'));
  if (/^\/layar(\/[1-9])?\/?$/.test(p)) return sendFile(res, path.join(PUBLIC_DIR, 'layar.html'));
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
  const line = '='.repeat(60);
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
        console.log(`     Operator   : ${base}/operator`);
        console.log(`     Panel juri : ${base}/juri`);
        console.log(`     Layar      : ${base}/layar   (layar 2: /layar/2, dst)`);
        console.log(`     Skor (HP)  : ${base}/skor`);
        activeTeams().forEach((t) => console.log(`     ${t.name.padEnd(10)} : ${base}/regu/${t.id}`));
      }
    });
  }
  if (configCreated) console.log('\n  File config.json dibuat otomatis (berisi PIN bawaan).');
  if (config.operatorPin === DEFAULT_CONFIG.operatorPin || config.juriPin === DEFAULT_CONFIG.juriPin) {
    console.log('  ! PIN masih bawaan. Ganti di config.json lalu jalankan ulang server.');
  }
  console.log('\n  Tekan Ctrl+C untuk menghentikan server.');
  console.log(line + '\n');
});

function shutdown() { saveNow(); saveLogNow(); process.exit(0); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
