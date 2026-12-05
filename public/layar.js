/* layar.js - layar penonton (tanpa kontrol). Alamat: /layar, /layar/2, /layar/3, ... */
(function () {
  'use strict';
  const { $, store, fmtReaction, BelAudio, BelSocket, paintConnection, applyEvent, inkFor, clock, fmtClock, BABAK_LABEL } = Bel;

  const m = location.pathname.match(/\/layar\/([1-9])/);
  const screenId = m ? m[1] : '1';
  document.title = 'Layar ' + screenId + ' - Bel Cerdas Cermat';

  let st = null;
  let sock = null;
  let lastKey = '';
  let boards = [];   // [{id -> {card, val}}] papan skor yang sedang tampil
  let timerEls = []; // elemen angka timer yang sedang tampil

  BelAudio.autoUnlock();
  BelAudio.bindMuteButton($('#muteBtn'));

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ---------- bagian-bagian tampilan ---------- */
  function scoreboard(compact) {
    const wrap = el('div', 'board' + (compact ? ' compact' : ''));
    wrap.dataset.n = String(st.teams.length);
    const map = {};
    st.teams.forEach((t) => {
      const card = el('div', 'board-card');
      card.style.setProperty('--team', t.color);
      const val = el('div', 'board-score', String((st.scores && st.scores[t.id]) || 0));
      card.append(el('div', 'board-name', t.name), val);
      map[t.id] = { card, val };
      wrap.appendChild(card);
    });
    boards.push(map);
    return wrap;
  }
  function statusBlock(big) {
    let mode = 'closed', main = 'BEL DITUTUP', sub = 'Menunggu juri membuka bel';
    if (st.open) { mode = 'open'; main = 'BEL TERBUKA'; sub = 'Siapa yang tercepat?'; const wt = (st.wrongTeams || []).map((id) => { const t = st.teams.find((x) => x.id === id); return t ? t.name : id; }); if (wt.length) sub = 'Rebutan! ' + wt.join(', ') + ' sudah menjawab salah'; }
    const box = el('div', 'bigstatus ' + (big ? 'is-big' : 'is-small'));
    box.dataset.mode = mode;
    box.append(el('div', 'bigstatus-main', main), el('div', 'bigstatus-sub', sub));
    if (st.falsed && st.falsed.length) {
      const names = st.falsed.map((id) => { const t = st.teams.find((x) => x.id === id); return t ? t.name : id; });
      box.appendChild(el('div', 'bigstatus-fs', 'Salah start: ' + names.join(', ')));
    }
    return box;
  }
  function timerBlock(big) {
    const b = el('div', 'timerbox ' + (big ? 'is-big' : 'is-small'));
    const d = el('div', 'timer-digits', '00:00');
    b.append(d, el('div', 'timer-note', BABAK_LABEL[st.babak] + ' · Soal ' + st.soal));
    timerEls.push(d);
    return b;
  }

  /* ---------- gambar ulang ---------- */
  function render() {
    if (!st) return;
    const view = st.screens[screenId] || 'gabungan';
    const winner = st.winner ? st.teams.find((t) => t.id === st.winner) : null;

    // layar pemenang otomatis
    const w = $('#winner');
    if (winner) {
      w.classList.remove('hidden');
      w.style.setProperty('--team', winner.color);
      w.style.setProperty('--on-team', inkFor(winner.color));
      $('#winnerName').textContent = winner.name;
      $('#winnerSub').textContent = st.reactionMs != null ? fmtReaction(st.reactionMs) + ' setelah bel dibuka' : 'paling cepat menekan bel';
    } else {
      w.classList.add('hidden');
    }

    // kunci agar tidak menggambar ulang kalau tidak ada yang berubah
    $('#roundInfo').textContent = BABAK_LABEL[st.babak] + ' · Soal ' + st.soal;
    const key = JSON.stringify([view, st.open, st.falsed, st.babak, st.soal, st.teams.map((t) => [t.id, t.name, t.color])]);
    if (key !== lastKey) { lastKey = key; build(view); }
    updateScores();
    tick();
  }

  function build(view) {
    boards = []; timerEls = [];
    const stage = $('#stage');
    stage.textContent = '';
    stage.dataset.view = view;
    if (view === 'skor') {
      stage.appendChild(scoreboard(false));
    } else if (view === 'pemenang') {
      stage.appendChild(statusBlock(true));
    } else if (view === 'timer') {
      stage.appendChild(timerBlock(true));
    } else { // gabungan
      const top = el('div', 'combo-top');
      top.append(statusBlock(false), timerBlock(false));
      stage.append(top, scoreboard(true));
    }
  }

  // Perbarui angka skor di tempat (dengan animasi) tanpa membangun ulang layar
  function updateScores() {
    const vals = st.teams.map((t) => (st.scores && st.scores[t.id]) || 0);
    const max = Math.max(...vals);
    boards.forEach((map) => {
      st.teams.forEach((t, i) => {
        const o = map[t.id];
        if (!o) return;
        const v = String(vals[i]);
        if (o.val.textContent !== v) {
          o.val.textContent = v;
          o.val.classList.remove('bump'); void o.val.offsetWidth; o.val.classList.add('bump');
        }
        o.card.classList.toggle('is-leader', max > 0 && vals[i] === max);
      });
    });
  }

  // Angka timer: dihitung dari jam server, jadi semua layar sama
  function tick() {
    if (!st) return;
    const t = st.timer;
    const ms = clock.remaining(t);
    const wt = $('#winnerTimer');
    wt.textContent = t.state === 'idle' ? '' : (t.state === 'finished' ? 'WAKTU HABIS' : fmtClock(ms));
    wt.classList.toggle('warn', (t.state === 'running' && ms <= 10000) || t.state === 'finished');
    timerEls.forEach((d) => {
      const txt = t.state === 'finished' ? 'WAKTU HABIS' : fmtClock(ms);
      if (d.textContent !== txt) d.textContent = txt;
      const box = d.parentNode;
      box.dataset.state = t.state;
      box.classList.toggle('warn', t.state === 'running' && ms <= 10000);
      box.classList.toggle('is-finished', t.state === 'finished');
    });
  }
  setInterval(tick, 200);

  /* ---------- pesan dari server ---------- */
  function onMessage(msg) {
    if (msg.type === 'state') { st = msg; clock.sync(msg); applyEvent(msg); render(); }
    else if (msg.type === 'winner') { BelAudio.winner(st && st.soundPack); }
    else if (msg.type === 'timerEnd') { BelAudio.timerEnd(); }
    else if (msg.type === 'reset') { BelAudio.stopSounds(); lastKey = ''; }
  }

  sock = new BelSocket({
    onOpen() { sock.send({ type: 'join', role: 'layar', screen: screenId }); },
    onMessage,
    onStatus(s) { paintConnection($('#dot'), { set textContent(v) {} }, s); },
  });

  /* ---------- kontrol kecil: layar penuh, kontras, auto-sembunyi ---------- */
  function setContrast(on) {
    document.body.classList.toggle('contrast', on);
    store.set('bel_contrast', on ? '1' : '0');
  }
  setContrast(store.get('bel_contrast') === '1' || new URLSearchParams(location.search).get('kontras') === '1');
  $('#contrastBtn').addEventListener('click', () => setContrast(!document.body.classList.contains('contrast')));

  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
    } catch (e) { /* abaikan */ }
  }
  $('#fsBtn').addEventListener('click', toggleFullscreen);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    if (e.key === 'c' || e.key === 'C') setContrast(!document.body.classList.contains('contrast'));
    if (e.key === 'd' || e.key === 'D') BelMode.toggle();
  });

  let hideTimer = null;
  function showControls() {
    $('#controls').classList.remove('faded');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => $('#controls').classList.add('faded'), 3000);
  }
  ['mousemove', 'touchstart', 'keydown'].forEach((ev) => document.addEventListener(ev, showControls, { passive: true }));
  showControls();
})();
