/* juri.js - panel juri sederhana (tanpa PIN, PIN menyusul di Tahap 2) */
(function () {
  'use strict';
  const { $, fmtReaction, BelAudio, BelSocket, paintConnection } = Bel;

  let st = null;
  let sock = null;

  BelAudio.autoUnlock();
  BelAudio.bindMuteButton($('#muteBtn'));
  BelAudio.onChange(paintAudioHint);

  function paintAudioHint() {
    $('#audioHint').classList.toggle('hidden', BelAudio.isUnlocked() || BelAudio.isMuted());
  }

  function render() {
    const card = $('#status');
    const toggle = $('#toggleBtn');
    const connected = !!(sock && sock.connected && st);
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
      const row = document.createElement('div');
      row.className = 'team-row' + (st.winner === t.id ? ' is-winner' : '') + (st.winner && st.winner !== t.id ? ' is-locked' : '');
      row.style.setProperty('--team', t.color);

      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      const name = document.createElement('span');
      name.className = 'team-row-name';
      name.textContent = t.name;
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = st.winner === t.id ? '🏆 MENANG' : st.winner ? 'Terkunci' : st.open ? 'Siap' : 'Menunggu';
      const conn = document.createElement('span');
      conn.className = 'team-conn ' + (t.connected ? 'on' : 'off');
      conn.textContent = t.connected ? '● HP tersambung' : '○ HP belum tersambung';

      row.append(swatch, name, tag, conn);
      list.appendChild(row);
    });
  }

  function onMessage(msg) {
    if (msg.type === 'state') { st = msg; render(); }
    else if (msg.type === 'winner') {
      BelAudio.ding();
      const card = $('#status');
      card.classList.remove('pop'); void card.offsetWidth; card.classList.add('pop');
    } else if (msg.type === 'reset') {
      BelAudio.stopSounds();
    }
  }

  $('#resetBtn').addEventListener('click', () => { BelAudio.unlock(); sock.send({ type: 'reset' }); });
  $('#toggleBtn').addEventListener('click', () => {
    BelAudio.unlock();
    if (!st) return;
    sock.send({ type: st.open ? 'lock' : 'unlock' });
  });

  sock = new BelSocket({
    onOpen() { sock.send({ type: 'join', role: 'juri' }); },
    onMessage,
    onStatus(s) { paintConnection($('#dot'), $('#connText'), s); render(); },
  });
  paintAudioHint();
  render();
})();
