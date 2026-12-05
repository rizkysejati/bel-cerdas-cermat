/* team.js - bel di HP peserta (/regu/A, /regu/B, ...) */
(function () {
  'use strict';
  const { $, getDeviceId, BelAudio, BelSocket, paintConnection, applyEvent, inkFor } = Bel;

  const m = location.pathname.match(/\/regu\/([A-Za-z])/);
  const teamId = (m ? m[1] : (new URLSearchParams(location.search).get('team') || '')).toUpperCase();

  let st = null;          // state terakhir dari server
  let joined = false;     // sudah diterima server sebagai regu ini?
  let blocked = null;     // {code, message} jika ditolak
  let wantForce = false;  // ambil alih regu dari HP lain
  let awaiting = false;   // sudah menekan, menunggu keputusan server
  let lastPress = 0;
  let view = 'offline';
  let sock = null;

  const bell = $('#bell'), bellLabel = $('#bellLabel'), bellSub = $('#bellSub');
  document.title = 'Regu ' + teamId + ' - Bel Cerdas Cermat';
  $('#teamName').textContent = 'Regu ' + teamId;
  BelAudio.autoUnlock();
  BelAudio.bindMuteButton($('#muteBtn'));

  function vibrate(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* iPhone tidak mendukung */ } }

  /* ---------- tampilan ---------- */
  function computeView() {
    if (blocked) return 'blocked';
    if (!sock || !sock.connected || !joined || !st) return 'offline';
    if (st.winner === teamId) return 'menang';
    if (st.winner) return 'terkunci';
    if (st.falsed && st.falsed.includes(teamId)) return 'salahstart';
    if (st.wrongTeams && st.wrongTeams.includes(teamId)) return 'salah';
    return st.open ? 'siap' : 'tutup';
  }

  function render() {
    view = computeView();
    document.body.dataset.view = view;

    const me = st && st.teams.find((t) => t.id === teamId);
    if (me) {
      $('#teamName').textContent = me.name;
      document.body.style.setProperty('--team', me.color);
      document.body.style.setProperty('--on-team', inkFor(me.color));
    }

    let label = 'MENYAMBUNG', sub = '', hint = 'Pastikan HP tersambung ke WiFi lomba.';
    if (view === 'siap') { label = 'SIAP'; sub = 'Tekan secepatnya!'; hint = 'Bel terbuka'; }
    else if (view === 'tutup') { label = 'BEL DITUTUP'; sub = 'Tunggu juri membuka bel'; hint = st.falseStart && !st.testMode ? 'Jangan menekan sebelum bel dibuka!' : ''; }
    else if (view === 'salahstart') { label = 'SALAH START'; sub = 'Terkunci sampai ronde berikutnya'; hint = 'Kamu menekan sebelum bel dibuka'; }
    else if (view === 'salah') { label = 'TERKUNCI'; sub = 'Jawabanmu salah di soal ini'; hint = 'Tunggu soal berikutnya'; }
    else if (view === 'terkunci') {
      const w = st.teams.find((t) => t.id === st.winner);
      label = 'TERKUNCI'; sub = (w ? w.name : 'Regu lain') + ' lebih dulu'; hint = 'Tunggu juri mereset bel';
    } else if (view === 'menang') { label = 'MENANG!'; sub = 'Kamu paling cepat'; hint = 'Jawab pertanyaan juri'; }
    else if (view === 'blocked') { label = 'TIDAK BISA'; hint = ''; }
    bellLabel.textContent = label;
    bellSub.textContent = sub;
    $('#hint').textContent = hint;
    bell.disabled = !(view === 'siap' || view === 'tutup');
    if (view === 'siap' && st.wrongTeams && st.wrongTeams.length) bellSub.textContent = 'Rebutan! Tekan secepatnya';

    const ov = $('#overlay');
    if (blocked) {
      $('#ovTitle').textContent = ({ kicked: 'Regu dipakai HP lain', noteam: 'Regu tidak ditemukan', locked: 'Regu sedang dipakai', banned: 'HP dikeluarkan', released: 'Dikeluarkan operator' })[blocked.code] || 'Regu sudah dipakai';
      $('#ovText').textContent = blocked.message;
      const b = $('#ovBtn');
      if (blocked.code === 'taken') { b.textContent = 'Ambil alih regu ini'; b.classList.remove('hidden'); }
      else if (blocked.code === 'kicked') { b.textContent = 'Pakai regu ini di HP ini'; b.classList.remove('hidden'); }
      else b.classList.add('hidden');
      ov.classList.remove('hidden');
    } else {
      ov.classList.add('hidden');
    }
  }

  /* ---------- tekan bel ---------- */
  function press() {
    BelAudio.unlock(); // harus di dalam sentuhan pengguna
    const now = performance.now();
    if (now - lastPress < 350) return; // cegah sentuhan ganda
    if (view !== 'siap' && view !== 'tutup') return;
    if (awaiting && view === 'siap') return;
    lastPress = now;
    // Selalu kirim ke server: server yang menentukan, bukan HP.
    if (!sock.send({ type: 'press', team: teamId })) return;
    if (view === 'siap') awaiting = true;
    bell.classList.remove('pressed'); void bell.offsetWidth; bell.classList.add('pressed');
    vibrate(60);
    BelAudio.beep(880, 0.12, 'sine', 0.3);
  }

  // pointerdown = langsung saat jari menyentuh (lebih cepat daripada click)
  bell.addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
  bell.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); press(); } });

  // cegah zoom / sentuhan ganda / menu tahan lama
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    const t = Date.now();
    if (t - lastTouchEnd < 350 && e.target.closest && e.target.closest('.bell')) e.preventDefault();
    lastTouchEnd = t;
  }, { passive: false });

  /* ---------- pesan dari server ---------- */
  function onMessage(msg) {
    switch (msg.type) {
      case 'joined': joined = true; blocked = null; render(); break;
      case 'joinError':
        joined = false;
        blocked = { code: msg.code, message: msg.message };
        render();
        break;
      case 'kicked':
        joined = false;
        blocked = { code: msg.reason === 'disabled' ? 'noteam' : msg.reason === 'released' ? 'released' : 'kicked', message: msg.message || 'Regu ini sekarang dibuka di perangkat lain.' };
        sock.stop();
        render();
        break;
      case 'state': st = msg; awaiting = false; Bel.clock.sync(msg); applyEvent(msg); render(); break;
      case 'winner':
        awaiting = false;
        if (msg.team === teamId) { BelAudio.winner(st && st.soundPack); vibrate([200, 100, 200, 100, 400]); }
        else { BelAudio.beep(280, 0.25, 'square', 0.18); vibrate(120); }
        break;
      case 'reset': awaiting = false; BelAudio.beep(660, 0.1, 'sine', 0.15); break;
      case 'ignored':
        awaiting = false;
        if (msg.reason === 'falsestart') {
          bell.classList.remove('shake'); void bell.offsetWidth; bell.classList.add('shake');
          vibrate([120, 60, 120]);
          BelAudio.beep(200, 0.3, 'square', 0.2);
        } else if (msg.reason === 'wrong') {
          bell.classList.remove('shake'); void bell.offsetWidth; bell.classList.add('shake');
          vibrate(80);
        } else if (msg.reason === 'closed') {
          bell.classList.remove('shake'); void bell.offsetWidth; bell.classList.add('shake');
          bellSub.textContent = 'Bel belum dibuka!';
          vibrate(80);
        }
        break;
      default: break;
    }
  }

  function sendJoin() {
    sock.send({ type: 'join', role: 'team', team: teamId, deviceId: getDeviceId(), force: wantForce });
    wantForce = false;
  }

  $('#ovBtn').addEventListener('click', () => {
    if (!blocked) return;
    if (blocked.code === 'kicked') { location.reload(); return; }
    wantForce = true;
    blocked = null;
    render();
    sendJoin();
  });

  sock = new BelSocket({
    onOpen() { joined = false; awaiting = false; if (!blocked) sendJoin(); },
    onMessage,
    onStatus(s) {
      if (!s.connected) joined = false;
      paintConnection($('#dot'), $('#connText'), s);
      render();
    },
  });
  render();
})();
