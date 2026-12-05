/* shared.js - dipakai semua halaman: koneksi WebSocket, suara, penyimpanan kecil */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);

  // localStorage kadang diblokir (mode privat) -> bungkus dengan try/catch
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* abaikan */ } },
  };

  // ID perangkat: supaya HP yang sama bisa tersambung ulang ke regunya tanpa ditolak
  function getDeviceId() {
    let id = store.get('bel_device_id');
    if (!id) {
      id = 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      store.set('bel_device_id', id);
    }
    return id;
  }

  function fmtReaction(ms) {
    if (ms == null) return '';
    return (ms / 1000).toFixed(2).replace('.', ',') + ' detik';
  }

  /* ---------------- SUARA (Web Audio API, tanpa file audio) ---------------- */
  const BelAudio = (function () {
    let ctx = null;
    let muted = store.get('bel_muted') === '1';
    let stopFn = null;
    const listeners = [];

    function notify() { listeners.forEach((cb) => { try { cb(); } catch (e) { /* abaikan */ } }); }

    function ensure() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        ctx.onstatechange = notify;
        loadWinnerSound();
      }
      return ctx;
    }

    // Harus dipanggil dari sentuhan/klik pengguna (aturan browser, terutama iPhone)
    function unlock() {
      const c = ensure();
      if (!c) return false;
      if (c.state === 'suspended') { try { c.resume(); } catch (e) { /* abaikan */ } }
      try { // bunyi hening 1 sampel, trik untuk iOS
        const b = c.createBuffer(1, 1, 22050);
        const s = c.createBufferSource();
        s.buffer = b; s.connect(c.destination); s.start(0);
      } catch (e) { /* abaikan */ }
      return c.state === 'running';
    }

    const isUnlocked = () => !!ctx && ctx.state === 'running';
    const isMuted = () => muted;
    const canPlay = () => !muted && isUnlocked();

    function beep(freq, dur, type, vol) {
      if (!canPlay()) return;
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq || 880;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.3, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.12));
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + (dur || 0.12) + 0.05);
    }

    // "Cring!" bel logam: beberapa nada tidak selaras yang cepat meredam, dibunyikan 2 kali
    function synthDing() {
      stopSounds();
      const base = 1320;
      const partials = [[1, 0.5], [2.76, 0.3], [5.4, 0.18], [8.93, 0.1]];
      const hits = [0, 0.22];
      const nodes = [];
      hits.forEach((off, h) => {
        const t = ctx.currentTime + off;
        const vol = h === 0 ? 1 : 0.8;
        partials.forEach(([mult, amp]) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = 'sine';
          o.frequency.value = base * mult;
          const life = 1.4 / Math.sqrt(mult);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(amp * vol * 0.6, t + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0001, t + life);
          o.connect(g); g.connect(ctx.destination);
          o.start(t); o.stop(t + life + 0.05);
          nodes.push(o);
        });
      });
      stopFn = () => { nodes.forEach((o) => { try { o.stop(); } catch (e) { /* abaikan */ } }); stopFn = null; };
    }
    // Suara pemenang: file /sounds/buzzer.mp3 (dimuat sekali, lalu diputar dari memori).
    // Jika file belum siap/gagal dimuat, dipakai bunyi "cring" buatan sebagai cadangan.
    let winnerBuf = null, winnerLoading = false;
    function loadWinnerSound() {
      if (winnerBuf || winnerLoading || !ctx) return;
      winnerLoading = true;
      fetch('/sounds/buzzer.mp3')
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
        .then((ab) => new Promise((ok, err) => ctx.decodeAudioData(ab, ok, err)))
        .then((buf) => { winnerBuf = buf; })
        .catch(() => { winnerLoading = false; });
    }
    function ding() {
      if (!canPlay()) return;
      if (!winnerBuf) { loadWinnerSound(); synthDing(); return; }
      stopSounds();
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      src.buffer = winnerBuf;
      g.gain.value = 1;
      src.connect(g); g.connect(ctx.destination);
      src.start();
      stopFn = () => { try { src.stop(); } catch (e) { /* abaikan */ } stopFn = null; };
      src.onended = () => { stopFn = null; };
    }
    // Sirine: nada naik-turun 2 kali (dibuat dengan kode, tanpa file)
    function synthSiren() {
      stopSounds();
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(600, t);
      for (let i = 0; i < 2; i++) {
        o.frequency.linearRampToValueAtTime(1100, t + i * 0.9 + 0.45);
        o.frequency.linearRampToValueAtTime(600, t + i * 0.9 + 0.9);
      }
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22, t + 0.05);
      g.gain.setValueAtTime(0.22, t + 1.65);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.85);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + 1.9);
      stopFn = () => { try { o.stop(); } catch (e) { /* abaikan */ } stopFn = null; };
    }
    // Suara pemenang sesuai paket suara pilihan operator: buzzer | bel | sirine
    function winner(pack) {
      if (!canPlay()) return;
      if (pack === 'bel') synthDing();
      else if (pack === 'sirine') synthSiren();
      else ding();
    }
    // Waktu habis: tiga bunyi "tit" pendek
    function timerEnd() {
      if (!canPlay()) return;
      [0, 0.22, 0.44].forEach((off) => setTimeout(() => beep(1000, 0.16, 'square', 0.25), off * 1000));
    }
    function stopSounds() { if (stopFn) stopFn(); }

    function setMuted(v) {
      muted = !!v;
      store.set('bel_muted', muted ? '1' : '0');
      if (muted) stopSounds();
      notify();
    }

    // Aktifkan suara otomatis pada sentuhan/klik pertama di halaman
    function autoUnlock() {
      const evs = ['pointerdown', 'touchend', 'click', 'keydown'];
      const handler = () => {
        unlock();
        if (isUnlocked()) evs.forEach((e) => document.removeEventListener(e, handler, true));
      };
      evs.forEach((e) => document.addEventListener(e, handler, true));
    }

    // Tombol mute: tulisan ikut berubah
    function bindMuteButton(btn) {
      const paint = () => {
        btn.textContent = muted ? 'Suara mati' : (isUnlocked() ? 'Suara aktif' : 'Ketuk untuk suara');
        btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
      };
      btn.addEventListener('click', () => { unlock(); setMuted(!muted); });
      listeners.push(paint);
      paint();
    }

    return { unlock, isUnlocked, isMuted, setMuted, beep, ding, winner, timerEnd, stopSounds, autoUnlock, bindMuteButton, onChange(cb) { listeners.push(cb); } };
  })();

  /* ---------------- KONEKSI WEBSOCKET + PING + AUTO-RECONNECT ---------------- */
  class BelSocket {
    // opts: onOpen(), onMessage(msg), onStatus({connected, ping})
    constructor(opts) {
      this.o = opts || {};
      this.ws = null;
      this.retry = 0;
      this.pingMs = null;
      this.rtts = [];
      this.connected = false;
      this.stopped = false;
      this.lastPong = 0;
      this.pingTimer = null;
      this.retryTimer = null;

      document.addEventListener('visibilitychange', () => { if (!document.hidden) this._ping(); });
      window.addEventListener('online', () => { if (!this.connected) this._reconnectNow(); });
      this.connect();
    }

    url() { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; }

    connect() {
      if (this.stopped) return;
      let ws;
      try { ws = new WebSocket(this.url()); } catch (e) { this._scheduleRetry(); return; }
      this.ws = ws;
      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.retry = 0;
        this.connected = true;
        this.lastPong = Date.now();
        this._startPing();
        if (this.o.onOpen) this.o.onOpen();
        this._status();
      };
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.type === 'pong') {
          this.pingMs = Math.max(0, Math.round(performance.now() - m.t));
          this.rtts.push(this.pingMs); if (this.rtts.length > 5) this.rtts.shift();
          this.lastPong = Date.now();
          this._status();
          return;
        }
        if (this.o.onMessage) this.o.onMessage(m);
      };
      ws.onclose = () => this._dropped(ws);
      ws.onerror = () => { try { ws.close(); } catch (e) { /* abaikan */ } };
    }

    _dropped(ws) {
      if (this.ws !== ws) return;
      this.ws = null;
      this.connected = false;
      this.pingMs = null;
      clearInterval(this.pingTimer);
      this._status();
      this._scheduleRetry();
    }

    _scheduleRetry() {
      if (this.stopped) return;
      clearTimeout(this.retryTimer);
      this.retry += 1;
      this.retryTimer = setTimeout(() => this.connect(), Math.min(3000, 300 * this.retry));
    }

    _reconnectNow() {
      if (this.stopped) return;
      clearTimeout(this.retryTimer);
      if (this.ws) { const w = this.ws; try { w.close(); } catch (e) { /* abaikan */ } this._dropped(w); }
      this.connect();
    }

    _startPing() {
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        // tidak ada balasan > 6 detik: anggap putus, sambung ulang
        if (this.connected && Date.now() - this.lastPong > 6000) { this._reconnectNow(); return; }
        this._ping();
      }, 2000);
      this._ping();
    }

    _ping() {
      const r = this.rtts.length ? Math.round(this.rtts.reduce((a, b) => a + b, 0) / this.rtts.length) : undefined;
      this.send({ type: 'ping', t: performance.now(), rtt: r });
    }

    _status() { if (this.o.onStatus) this.o.onStatus({ connected: this.connected, ping: this.pingMs }); }

    send(obj) {
      if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; }
      return false;
    }

    stop() { // berhenti menyambung ulang (mis. HP lain mengambil alih regu)
      this.stopped = true;
      clearTimeout(this.retryTimer);
      clearInterval(this.pingTimer);
      if (this.ws) { try { this.ws.close(); } catch (e) { /* abaikan */ } }
      this.connected = false;
      this._status();
    }
  }

  // Teks status koneksi + warna titik
  function paintConnection(dotEl, textEl, s) {
    let cls = 'off', txt = 'Terputus - menyambung ulang...';
    if (s.connected) {
      const p = s.ping;
      cls = p == null ? 'ok' : p < 100 ? 'good' : p < 250 ? 'ok' : 'bad';
      txt = 'Terhubung' + (p == null ? '' : ' · ' + p + ' ms');
    }
    dotEl.className = 'dot ' + cls;
    textEl.textContent = txt;
  }

  // Warna teks yang terbaca di atas warna regu (gelap -> putih, terang -> tinta gelap)
  function inkFor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#2b2250';
    const n = parseInt(m[1], 16);
    const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return L > 0.35 ? '#2b2250' : '#ffffff';
  }

  // Token login (PIN) disimpan per peran supaya refresh halaman tidak minta PIN lagi
  const auth = {
    get(role) { return store.get('bel_token_' + role); },
    set(role, t) { store.set('bel_token_' + role, t); },
    clear(role) { try { localStorage.removeItem('bel_token_' + role); } catch (e) { /* abaikan */ } },
  };

  // Terapkan pengaturan acara dari server: tema, nama acara, logo, banner mode tes
  function applyEvent(st) {
    if (!st) return;
    document.body.dataset.theme = st.theme || 'pastel';
    document.querySelectorAll('[data-event-name]').forEach((el) => { el.textContent = st.eventName || ''; });
    document.querySelectorAll('[data-event-logo]').forEach((img) => {
      if (st.logo) {
        if (img.getAttribute('src') !== st.logo) img.src = st.logo;
        img.classList.remove('hidden');
      } else {
        img.classList.add('hidden');
        img.removeAttribute('src');
      }
    });
    let b = document.getElementById('testBanner');
    if (st.testMode) {
      if (!b) {
        b = document.createElement('div');
        b.id = 'testBanner';
        b.className = 'test-banner';
        b.textContent = 'MODE TES - hasil tidak dihitung';
        document.body.appendChild(b);
      }
    } else if (b) {
      b.remove();
    }
  }

  /* ---------- jam server & timer ---------- */
  let clockOffset = 0; // server - perangkat ini (ms)
  const clock = {
    sync(st) { if (st && st.serverTime) clockOffset = st.serverTime - Date.now(); },
    now() { return Date.now() + clockOffset; },
    // sisa waktu timer (ms)
    remaining(t) {
      if (!t) return 0;
      if (t.state === 'running') return Math.max(0, t.endsAt - clock.now());
      if (t.state === 'finished') return 0;
      return t.state === 'paused' ? t.remainingMs : (t.remainingMs != null ? t.remainingMs : t.seconds * 1000);
    },
  };
  function fmtClock(ms) {
    const s = Math.ceil(Math.max(0, ms) / 1000);
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  const BABAK_LABEL = { penyisihan: 'Penyisihan', semifinal: 'Semifinal', final: 'Final' };

  /* ---------- dialog cantik (pengganti prompt / confirm / alert bawaan browser) ---------- */
  const dialog = (function () {
    function mk(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
    function open(o) {
      return new Promise((resolve) => {
        const prevFocus = document.activeElement;
        const back = mk('div', 'dlg-back');
        const box = mk('div', 'dlg');
        box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
        if (o.icon) box.appendChild(mk('div', 'dlg-icon', o.icon));
        box.appendChild(mk('h3', 'dlg-title', o.title || ''));
        if (o.text) box.appendChild(mk('p', 'dlg-text', o.text));
        let input = null;
        const err = mk('div', 'dlg-err');
        if (o.input) {
          input = mk('input', 'dlg-input');
          input.type = 'number'; input.inputMode = 'numeric'; input.step = '1';
          input.value = o.value != null ? String(o.value) : '';
          if (o.min != null) input.min = o.min;
          if (o.max != null) input.max = o.max;
          box.append(input, err);
        }
        const row = mk('div', 'dlg-actions');
        const cancel = mk('button', 'btn btn-soft', o.cancelText === null ? '' : (o.cancelText || 'Batal')); cancel.type = 'button';
        const okb = mk('button', 'btn ' + (o.danger ? 'btn-danger' : 'btn-primary'), o.okText || 'OK'); okb.type = 'button';
        if (o.cancelText !== null) row.appendChild(cancel);
        row.appendChild(okb); box.appendChild(row);
        back.appendChild(box); document.body.appendChild(back);
        function close(val) {
          document.removeEventListener('keydown', onKey, true);
          back.classList.add('out');
          setTimeout(() => back.remove(), 150);
          if (prevFocus && prevFocus.focus) { try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* abaikan */ } }
          resolve(val);
        }
        function submit() {
          if (!input) return close(true);
          const raw = input.value.trim();
          const n = Number(raw);
          if (raw === '' || !Number.isInteger(n)) { err.textContent = o.errText || 'Isi dengan bilangan bulat, contoh: 40'; input.classList.add('bad'); input.focus(); return; }
          if ((o.min != null && n < o.min) || (o.max != null && n > o.max)) { err.textContent = 'Isi angka ' + o.min + ' sampai ' + o.max + '.'; input.classList.add('bad'); input.focus(); return; }
          close(n);
        }
        function onKey(e) {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(o.input ? null : false); }
          else if (e.key === 'Enter' && document.activeElement !== cancel) { e.preventDefault(); e.stopPropagation(); submit(); }
        }
        document.addEventListener('keydown', onKey, true);
        back.addEventListener('mousedown', (e) => { if (e.target === back) close(o.input ? null : false); });
        cancel.addEventListener('click', () => close(o.input ? null : false));
        okb.addEventListener('click', submit);
        if (input) { input.addEventListener('input', () => { err.textContent = ''; input.classList.remove('bad'); }); input.focus(); input.select(); }
        else okb.focus();
      });
    }
    return {
      // minta angka bulat -> Promise<number|null>
      number: (o) => open(Object.assign({ input: true, okText: 'Simpan' }, o)),
      // konfirmasi -> Promise<boolean>
      confirm: (o) => open(Object.assign({ okText: 'Ya' }, o)),
      // pemberitahuan -> Promise<true>
      alert: (o) => open(Object.assign({ cancelText: null, okText: 'Mengerti', icon: '' }, o)),
    };
  })();

  /* ---------- watermark pembuat (semua halaman, ikut tercetak) ---------- */
  function addCredit() {
    if (document.querySelector('.site-credit')) return;
    const f = document.createElement('footer');
    f.className = 'site-credit';
    f.append('Dibuat oleh Rizky Dwi Karunia Sejati · ');
    [['GitHub', 'https://github.com/rizkysejati'], ['Instagram', 'https://instagram.com/iky.ikyy_']].forEach((x, i) => {
      if (i) f.append(' · ');
      const a = document.createElement('a'); a.href = x[1]; a.target = '_blank'; a.rel = 'noopener'; a.textContent = x[0]; f.appendChild(a);
    });
    document.body.appendChild(f);
  }
  if (document.body) addCredit(); else document.addEventListener('DOMContentLoaded', addCredit);

  window.Bel = { dialog, clock, fmtClock, BABAK_LABEL, $, store, getDeviceId, fmtReaction, BelAudio, BelSocket, paintConnection, auth, applyEvent, inkFor };
})();
