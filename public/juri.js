/* juri.js - panel juri: login PIN, tombol mengikuti izin dari operator */
(function () {
  'use strict';
  const { $, fmtReaction, BelAudio, BelSocket, paintConnection, auth, applyEvent, inkFor } = Bel;

  let st = null;
  let sock = null;
  let role = null;       // 'juri' atau 'operator' setelah berhasil masuk
  let deniedTimer = null;

  const panels = BelPanels.create({ role: 'juri', send: (m) => sock && sock.send(m), perm: (k) => perm(k), token: () => auth.get('juri') });

  BelAudio.autoUnlock();
  BelAudio.bindMuteButton($('#muteBtn'));
  BelAudio.onChange(paintAudioHint);

  function paintAudioHint() {
    $('#audioHint').classList.toggle('hidden', BelAudio.isUnlocked() || BelAudio.isMuted());
  }

  /* ---------- login ---------- */
  function showLogin(msg) {
    role = null;
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    $('#loginErr').textContent = msg || '';
    setTimeout(() => $('#pin').focus(), 50);
  }
  function showApp() {
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
  }

  $('#loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const pin = $('#pin').value.trim();
    if (!pin) { $('#loginErr').textContent = 'Isi PIN dulu.'; return; }
    if (!sock.send({ type: 'auth', role: 'juri', pin })) $('#loginErr').textContent = 'Belum tersambung ke server.';
  });
  $('#logoutBtn').addEventListener('click', () => { auth.clear('juri'); location.reload(); });

  /* ---------- tampilan ---------- */
  const perm = (k) => role === 'operator' || !!(st && st.permissions && st.permissions[k]);

  function render() {
    if (!role) return;
    if (st) panels.update(st);
    const card = $('#status');
    const toggle = $('#toggleBtn');
    const connected = !!(sock && sock.connected && st);

    document.querySelectorAll('[data-perm]').forEach((el) => el.classList.toggle('hidden', !perm(el.dataset.perm)));
    const anyControl = perm('reset') || perm('bukaTutup');
    $('#controls').classList.toggle('hidden', !anyControl);
    $('#noControls').classList.toggle('hidden', anyControl);
    $('#resetBtn').disabled = !connected;

    if (!connected) {
      card.dataset.mode = 'offline';
      $('#statusKicker').textContent = 'Status bel';
      $('#statusMain').textContent = 'TIDAK TERHUBUNG';
      $('#statusSub').textContent = 'Menyambung ke server...';
      toggle.disabled = true;
      return;
    }

    card.style.removeProperty('--team');
    if (st.winner) {
      const w = st.teams.find((t) => t.id === st.winner);
      card.dataset.mode = 'winner';
      card.style.setProperty('--team', w ? w.color : '#ffd34e');
      card.style.setProperty('--on-team', inkFor(w ? w.color : '#ffd34e'));
      $('#statusKicker').textContent = 'Pemenang bel';
      $('#statusMain').textContent = w ? w.name.toUpperCase() : 'REGU ' + st.winner;
      $('#statusSub').textContent = st.reactionMs != null
        ? 'Menekan ' + fmtReaction(st.reactionMs) + ' setelah bel dibuka. Regu lain terkunci.'
        : 'Regu lain terkunci. Tekan RESET untuk soal berikutnya.';
      toggle.textContent = '▶ BUKA BEL';
      toggle.disabled = true;
    } else if (st.open) {
      card.dataset.mode = 'open';
      $('#statusKicker').textContent = 'Status bel';
      $('#statusMain').textContent = 'BEL TERBUKA';
      $('#statusSub').textContent = 'Menunggu regu menekan bel...';
      toggle.textContent = '■ TUTUP BEL';
      toggle.disabled = false;
    } else {
      card.dataset.mode = 'closed';
      $('#statusKicker').textContent = 'Status bel';
      $('#statusMain').textContent = 'BEL DITUTUP';
      $('#statusSub').textContent = 'Tekan BUKA BEL saat soal selesai dibacakan.';
      toggle.textContent = '▶ BUKA BEL';
      toggle.disabled = false;
    }
    toggle.classList.toggle('btn-open', !st.open);
    toggle.classList.toggle('btn-close', st.open);

    const list = $('#teamList');
    list.textContent = '';
    st.teams.forEach((t) => {
      const falsed = st.falsed && st.falsed.includes(t.id);
      const row = document.createElement('div');
      row.className = 'team-row' + (st.winner === t.id ? ' is-winner' : '') + (st.winner && st.winner !== t.id ? ' is-locked' : '') + (falsed ? ' is-falsed' : '');
      row.style.setProperty('--team', t.color);

      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      const name = document.createElement('span');
      name.className = 'team-row-name';
      name.textContent = t.name;
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = st.winner === t.id ? '🏆 MENANG' : falsed ? '⛔ Salah start' : st.winner ? 'Terkunci' : st.open ? 'Siap' : 'Menunggu';
      const conn = document.createElement('span');
      conn.className = 'team-conn ' + (t.connected ? 'on' : 'off');
      conn.textContent = t.connected ? '● HP tersambung' : '○ HP belum tersambung';

      row.append(swatch, name, tag, conn);
      list.appendChild(row);
    });
  }

  /* ---------- pesan dari server ---------- */
  function onMessage(msg) {
    switch (msg.type) {
      case 'authOk': auth.set('juri', msg.token); break;
      case 'joined': role = msg.role; $('#pin').value = ''; showApp(); render(); break;
      case 'authError':
        if (msg.code === 'badtoken') { auth.clear('juri'); showLogin('Sesi habis. Masukkan PIN lagi.'); }
        else if (msg.code === 'locked') showLogin('Terlalu banyak PIN salah. Coba lagi dalam ' + msg.seconds + ' detik.');
        else showLogin('PIN salah. Sisa percobaan: ' + msg.left + '.');
        break;
      case 'state': st = msg; applyEvent(msg); render(); break;
      case 'log': case 'logAdd': panels.onMessage(msg); break;
      case 'timerEnd': BelAudio.timerEnd(); break;
      case 'winner': {
        BelAudio.winner(st && st.soundPack);
        const card = $('#status');
        card.classList.remove('pop'); void card.offsetWidth; card.classList.add('pop');
        break;
      }
      case 'reset': BelAudio.stopSounds(); break;
      case 'denied': {
        const d = $('#deniedMsg');
        d.textContent = 'Fitur ini tidak diizinkan oleh operator.';
        d.classList.remove('hidden');
        clearTimeout(deniedTimer);
        deniedTimer = setTimeout(() => d.classList.add('hidden'), 3000);
        break;
      }
      default: break;
    }
  }

  $('#resetBtn').addEventListener('click', () => { BelAudio.unlock(); sock.send({ type: 'reset' }); });
  $('#toggleBtn').addEventListener('click', () => {
    BelAudio.unlock();
    if (!st) return;
    sock.send({ type: st.open ? 'lock' : 'unlock' });
  });

  sock = new BelSocket({
    onOpen() {
      const token = auth.get('juri');
      if (token) sock.send({ type: 'join', role: 'juri', token });
      else showLogin('');
    },
    onMessage,
    onStatus(s) {
      paintConnection($('#dot'), $('#connText'), s);
      paintConnection($('#dotL'), $('#connTextL'), s);
      render();
    },
  });
  paintAudioHint();
})();
