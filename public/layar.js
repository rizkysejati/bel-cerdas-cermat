/* layar.js - layar penonton (tanpa kontrol). Alamat: /layar, /layar/2, /layar/3, ... */
(function () {
  'use strict';
  const { $, store, fmtReaction, BelAudio, BelSocket, paintConnection, applyEvent, inkFor } = Bel;

  const m = location.pathname.match(/\/layar\/([1-9])/);
  const screenId = m ? m[1] : '1';
  document.title = 'Layar ' + screenId + ' - Bel Cerdas Cermat';

  let st = null;
  let sock = null;
  let lastKey = '';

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
    st.teams.forEach((t) => {
      const card = el('div', 'board-card');
      card.style.setProperty('--team', t.color);
      card.append(el('div', 'board-name', t.name), el('div', 'board-score', String((st.scores && st.scores[t.id]) || 0)));
      wrap.appendChild(card);
    });
    return wrap;
  }
  function statusBlock(big) {
    let mode = 'closed', main = 'BEL DITUTUP', sub = 'Menunggu juri membuka bel';
    if (st.open) { mode = 'open'; main = 'BEL TERBUKA'; sub = 'Siapa yang tercepat?'; }
    const box = el('div', 'bigstatus ' + (big ? 'is-big' : 'is-small'));
    box.dataset.mode = mode;
    box.append(el('div', 'bigstatus-main', main), el('div', 'bigstatus-sub', sub));
    if (st.falsed && st.falsed.length) {
      const names = st.falsed.map((id) => { const t = st.teams.find((x) => x.id === id); return t ? t.name : id; });
      box.appendChild(el('div', 'bigstatus-fs', '⛔ Salah start: ' + names.join(', ')));
    }
    return box;
  }
  function timerBlock(big) {
    const b = el('div', 'timerbox ' + (big ? 'is-big' : 'is-small'));
    b.append(el('div', 'timer-digits', '00:00'), el('div', 'timer-note', 'Timer aktif di Tahap 3'));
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
    const key = JSON.stringify([view, st.open, st.falsed, st.teams.map((t) => [t.id, t.name, t.color]), st.scores]);
    if (key === lastKey) return;
    lastKey = key;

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

  /* ---------- pesan dari server ---------- */
  function onMessage(msg) {
    if (msg.type === 'state') { st = msg; applyEvent(msg); render(); }
    else if (msg.type === 'winner') { BelAudio.ding(); }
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
