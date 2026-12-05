/* operator.js - panel operator: pengaturan acara, regu, izin juri, layar, opsi */
(function () {
  'use strict';
  const { $, BelAudio, BelSocket, paintConnection, auth, applyEvent } = Bel;

  const THEMES = [['pastel', 'Pastel', '#8b7cf6'], ['laut', 'Laut', '#3b9be8'], ['hutan', 'Hutan', '#3fae6a'], ['senja', 'Senja', '#f08a4b'], ['permen', 'Permen', '#ec6fa8']];
  // [kunci, nama, aktif?]
  const PERMS = [
    ['bukaTutup', 'Buka / tutup bel', true],
    ['reset', 'Reset ronde', true],
    ['skor', 'Ubah skor', true],
    ['timer', 'Timer', true],
    ['soal', 'Ganti soal', true],
    ['benarSalah', 'Tandai benar / salah', true],
    ['riwayat', 'Lihat riwayat', true],
  ];
  const VIEWS = [['gabungan', 'Gabungan (status + skor)'], ['skor', 'Papan skor'], ['pemenang', 'Pemenang bel'], ['timer', 'Timer besar']];
  const SCREEN_SLOTS = ['1', '2', '3', '4'];

  let st = null;
  let sock = null;
  let built = false;
  let dirtyEvent = false;
  let dirtyTeams = false;

  const panels = BelPanels.create({ role: 'operator', send: (m) => sock && sock.send(m), perm: () => true, token: () => auth.get('operator') });
  let dirtyRules = false;
  let dirtySeconds = false;

  BelAudio.autoUnlock();
  BelAudio.bindMuteButton($('#muteBtn'));

  /* ---------- login ---------- */
  function showLogin(msg) {
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    $('#loginErr').textContent = msg || '';
    setTimeout(() => $('#pin').focus(), 50);
  }
  function showApp() { $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); }

  $('#loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const pin = $('#pin').value.trim();
    if (!pin) { $('#loginErr').textContent = 'Isi PIN dulu.'; return; }
    if (!sock.send({ type: 'auth', role: 'operator', pin })) $('#loginErr').textContent = 'Belum tersambung ke server.';
  });
  $('#logoutBtn').addEventListener('click', () => { auth.clear('operator'); location.reload(); });

  /* ---------- bangun form (sekali) ---------- */
  function build() {
    built = true;

    // tema
    const tl = $('#themeList');
    THEMES.forEach(([id, label, color]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'theme-btn'; b.dataset.theme = id;
      b.innerHTML = '<span class="theme-dot"></span><span class="theme-name"></span>';
      b.querySelector('.theme-dot').style.background = color;
      b.querySelector('.theme-name').textContent = label;
      b.addEventListener('click', () => sock.send({ type: 'setEvent', theme: id }));
      tl.appendChild(b);
    });

    // baris regu (6)
    const tr = $('#teamRows');
    for (let i = 0; i < 6; i++) {
      const id = 'ABCDEF'[i];
      const row = document.createElement('div');
      row.className = 'team-edit-row'; row.dataset.id = id;
      const tag = document.createElement('span'); tag.className = 'team-edit-id'; tag.textContent = id;
      const name = document.createElement('input'); name.type = 'text'; name.className = 'input'; name.maxLength = 30; name.setAttribute('aria-label', 'Nama regu ' + id);
      const color = document.createElement('input'); color.type = 'color'; color.className = 'color-input'; color.setAttribute('aria-label', 'Warna regu ' + id);
      [name, color].forEach((x) => x.addEventListener('input', () => { dirtyTeams = true; }));
      row.append(tag, name, color);
      tr.appendChild(row);
    }
    $('#teamCount').addEventListener('change', () => { dirtyTeams = true; paintTeamRowsActive(); });

    // izin juri
    const pl = $('#permList');
    PERMS.forEach(([key, label, live]) => {
      const lab = document.createElement('label');
      lab.className = 'perm-item';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.perm = key;
      cb.addEventListener('change', sendPerms);
      const span = document.createElement('span'); span.textContent = label;
      lab.append(cb, span);
      if (!live) { const t = document.createElement('small'); t.className = 'soon'; t.textContent = 'aktif di Tahap 3'; lab.appendChild(t); }
      pl.appendChild(lab);
    });

    // layar
    const sl = $('#screenList');
    SCREEN_SLOTS.forEach((id) => {
      const row = document.createElement('div');
      row.className = 'screen-row'; row.dataset.screen = id;
      const dot = document.createElement('span'); dot.className = 'dot off';
      const name = document.createElement('a'); name.className = 'screen-name'; name.href = id === '1' ? '/layar' : '/layar/' + id; name.target = '_blank'; name.rel = 'noopener'; name.textContent = 'Layar ' + id;
      const sel = document.createElement('select'); sel.className = 'select'; sel.setAttribute('aria-label', 'Tampilan layar ' + id);
      VIEWS.forEach(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = l; sel.appendChild(o); });
      sel.addEventListener('change', () => sock.send({ type: 'setScreenView', screen: id, view: sel.value }));
      row.append(dot, name, sel);
      sl.appendChild(row);
    });
  }

  function paintTeamRowsActive() {
    const n = Number($('#teamCount').value);
    document.querySelectorAll('.team-edit-row').forEach((row, i) => row.classList.toggle('inactive', i >= n));
  }

  function sendPerms() {
    const permissions = {};
    document.querySelectorAll('#permList input[type=checkbox]').forEach((cb) => { permissions[cb.dataset.perm] = cb.checked; });
    sock.send({ type: 'setPermissions', permissions });
  }

  /* ---------- isi form dari state ---------- */
  function render() {
    if (!st || !built) return;

    // kontrol cepat
    const stat = $('#opStatus');
    const t = $('#opToggle');
    if (st.winner) {
      const w = st.teams.find((x) => x.id === st.winner);
      stat.dataset.mode = 'winner';
      stat.textContent = 'PEMENANG: ' + (w ? w.name : st.winner);
      t.textContent = 'BUKA BEL'; t.disabled = true;
    } else if (st.open) {
      stat.dataset.mode = 'open'; stat.textContent = 'BEL TERBUKA';
      t.textContent = 'TUTUP BEL'; t.disabled = false;
    } else {
      stat.dataset.mode = 'closed'; stat.textContent = 'BEL DITUTUP';
      t.textContent = 'BUKA BEL'; t.disabled = false;
    }
    t.classList.toggle('btn-open', !st.open);
    t.classList.toggle('btn-close', st.open);

    // tema
    document.querySelectorAll('.theme-btn').forEach((b) => b.classList.toggle('on', b.dataset.theme === st.theme));

    // nama acara
    if (!dirtyEvent) $('#eventName').value = st.eventName;

    // regu
    if (!dirtyTeams) {
      $('#teamCount').value = String(st.teamCount);
      document.querySelectorAll('.team-edit-row').forEach((row) => {
        const team = st.teamsAll ? st.teamsAll.find((x) => x.id === row.dataset.id) : st.teams.find((x) => x.id === row.dataset.id);
        const inputs = row.querySelectorAll('input');
        if (team) { inputs[0].value = team.name; inputs[1].value = team.color; }
      });
      paintTeamRowsActive();
    }

    panels.update(st);

    // aturan skor, suara, timer
    if (!dirtyRules) {
      $('#ruleCorrect').value = st.rules.correct; $('#ruleWrong').value = st.rules.wrong;
      $('#ruleStealCorrect').value = st.rules.stealCorrect; $('#ruleStealWrong').value = st.rules.stealWrong;
    }
    if (!dirtySeconds) $('#timerSeconds').value = st.timer.seconds;
    $('#soundPack').value = st.soundPack;
    $('#optAutoTimer').checked = !!st.autoTimer;

    // opsi
    $('#optFalse').checked = !!st.falseStart;
    $('#optLock').checked = !!st.lockTeams;
    $('#optLockout').checked = !!st.lockoutWrong;
    $('#optRebutan').checked = !!st.autoRebutan;
    $('#optRebutan').disabled = !st.lockoutWrong;
    $('#lastBackup').textContent = st.lastBackup ? 'Cadangan terakhir: ' + new Date(st.lastBackup.at || st.lastBackup.time || Date.now()).toLocaleString('id-ID') : 'Belum ada cadangan.';
    $('#optTest').checked = !!st.testMode;

    // izin
    document.querySelectorAll('#permList input[type=checkbox]').forEach((cb) => { cb.checked = !!st.permissions[cb.dataset.perm]; });

    // layar
    document.querySelectorAll('.screen-row').forEach((row) => {
      const id = row.dataset.screen;
      row.querySelector('select').value = st.screens[id] || 'gabungan';
      row.querySelector('.dot').className = 'dot ' + (st.online.layar.includes(id) ? 'good' : 'off');
    });

    // daftar HP regu + tombol lepas
    const hl = $('#teamHolders');
    const hsig = JSON.stringify(st.teams.map((x) => [x.id, x.name, x.color, x.connected]));
    if (hl.dataset.sig !== hsig) {
      hl.dataset.sig = hsig;
      hl.textContent = '';
      st.teams.forEach((x) => {
        const row = document.createElement('div'); row.className = 'holder-row';
        row.style.setProperty('--team', x.color); row.dataset.team = x.id;
        const sw = document.createElement('span'); sw.className = 'swatch';
        const nm = document.createElement('b'); nm.textContent = x.name;
        const stt = document.createElement('span'); stt.className = 'muted'; stt.textContent = x.connected ? 'HP tersambung' : 'HP belum tersambung';
        const nt = document.createElement('span'); nt.className = 'net';
        row.append(sw, nm, stt, nt);
        if (x.connected) {
          const a = document.createElement('button'); a.type = 'button'; a.className = 'btn btn-soft btn-mini'; a.textContent = 'Lepas HP';
          a.addEventListener('click', () => Bel.dialog.confirm({ title: 'Lepas HP ' + x.name + '?', text: 'HP yang sekarang dipakai akan dikeluarkan. Regu bisa tersambung lagi dari HP mana pun.', okText: 'Lepas' }).then((y) => { if (y) sock.send({ type: 'releaseTeam', team: x.id }); }));
          const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-danger btn-mini'; b.textContent = 'Lepas & blokir';
          b.addEventListener('click', () => Bel.dialog.confirm({ title: 'Lepas dan blokir HP ' + x.name + '?', text: 'HP itu dikeluarkan dan tidak bisa masuk regu mana pun selama 10 menit.', okText: 'Lepas & blokir', danger: true }).then((y) => { if (y) sock.send({ type: 'releaseTeam', team: x.id, ban: true }); }));
          row.append(a, b);
        }
        hl.appendChild(row);
      });
    }

    // info
    const onTeams = st.teams.filter((x) => x.connected).length;
    const extra = st.online.layar.filter((id) => !SCREEN_SLOTS.includes(id));
    $('#onlineInfo').textContent = 'HP regu: ' + onTeams + ' dari ' + st.teams.length + '  ·  Juri: ' + st.online.juri + '  ·  Layar aktif: ' + (st.online.layar.length ? st.online.layar.join(', ') : 'tidak ada') + (extra.length ? ' (layar ' + extra.join(', ') + ' memakai tampilan bawaan)' : '');
  }

  /* ---------- aksi ---------- */
  $('#opToggle').addEventListener('click', () => { if (st) sock.send({ type: st.open ? 'lock' : 'unlock' }); });
  $('#opReset').addEventListener('click', () => sock.send({ type: 'reset' }));
  $('#opResetAll').addEventListener('click', () => {
    Bel.dialog.confirm({ title: 'Reset semua?', text: 'Pemenang, salah start, timer, skor, dan nomor soal akan dikosongkan. Masih bisa diurungkan.', okText: 'Ya, reset semua', danger: true }).then((y) => { if (y) sock.send({ type: 'resetAll' }); });
  });

  $('#eventName').addEventListener('input', () => { dirtyEvent = true; });
  function saveEvent() {
    const name = $('#eventName').value.trim();
    if (!name) return;
    sock.send({ type: 'setEvent', name });
    dirtyEvent = false;
  }
  $('#saveEvent').addEventListener('click', saveEvent);
  $('#eventName').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveEvent(); });

  $('#saveTeams').addEventListener('click', () => {
    const teams = [];
    document.querySelectorAll('.team-edit-row').forEach((row) => {
      const inputs = row.querySelectorAll('input');
      teams.push({ id: row.dataset.id, name: inputs[0].value.trim() || 'Regu ' + row.dataset.id, color: inputs[1].value });
    });
    sock.send({ type: 'setTeams', count: Number($('#teamCount').value), teams });
    dirtyTeams = false;
    $('#teamMsg').textContent = 'Tersimpan';
    setTimeout(() => { $('#teamMsg').textContent = ''; }, 2000);
  });

  document.querySelectorAll('.rules-grid input').forEach((i) => i.addEventListener('input', () => { dirtyRules = true; }));
  $('#saveRules').addEventListener('click', () => {
    const num = (id) => Number($(id).value);
    const rules = { correct: num('#ruleCorrect'), wrong: num('#ruleWrong'), stealCorrect: num('#ruleStealCorrect'), stealWrong: num('#ruleStealWrong') };
    if (Object.values(rules).some((v) => !Number.isInteger(v) || v < 0 || v > 1000)) { $('#rulesMsg').textContent = 'Isi dengan bilangan bulat 0 - 1000.'; return; }
    sock.send({ type: 'setRules', rules });
    dirtyRules = false;
    $('#rulesMsg').textContent = 'Tersimpan';
    setTimeout(() => { $('#rulesMsg').textContent = ''; }, 2000);
  });
  $('#timerSeconds').addEventListener('input', () => { dirtySeconds = true; });
  $('#saveTimerSeconds').addEventListener('click', () => {
    const v = Number($('#timerSeconds').value);
    if (!Number.isInteger(v) || v < 5 || v > 3600) { Bel.dialog.alert({ title: 'Durasi tidak valid', text: 'Isi durasi timer 5 sampai 3600 detik.' }); return; }
    sock.send({ type: 'setSettings', timerSeconds: v });
    dirtySeconds = false;
  });
  $('#optAutoTimer').addEventListener('change', (e) => sock.send({ type: 'setSettings', autoTimer: e.target.checked }));
  $('#soundPack').addEventListener('change', (e) => sock.send({ type: 'setSettings', soundPack: e.target.value }));
  $('#soundTest').addEventListener('click', () => { BelAudio.unlock(); BelAudio.winner($('#soundPack').value); });
  $('#opResetScores').addEventListener('click', () => {
    Bel.dialog.confirm({ title: 'Kosongkan semua skor?', text: 'Semua regu kembali ke 0. Masih bisa diurungkan.', okText: 'Ya, kosongkan', danger: true }).then((y) => { if (y) sock.send({ type: 'resetScores' }); });
  });

  $('#optLockout').addEventListener('change', (e) => sock.send({ type: 'setSettings', lockoutWrong: e.target.checked }));
  $('#optRebutan').addEventListener('change', (e) => sock.send({ type: 'setSettings', autoRebutan: e.target.checked }));
  $('#backupNow').addEventListener('click', () => sock.send({ type: 'backupNow' }));
  $('#backupRestore').addEventListener('click', () => {
    const name = $('#backupSel').value;
    if (!name) return;
    Bel.dialog.confirm({ title: 'Pulihkan cadangan?', text: 'Skor dan riwayat kembali ke ' + $('#backupSel').selectedOptions[0].textContent + '. Keadaan sekarang dicadangkan dulu.', okText: 'Pulihkan', danger: true }).then((y) => { if (y) sock.send({ type: 'restoreBackup', name }); });
  });
  function fillBackups(list) {
    const sel = $('#backupSel'); sel.textContent = '';
    (list || []).forEach((n) => { const o = document.createElement('option'); o.value = n; const m = n.match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/); o.textContent = m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] + ':' + m[6] : n; sel.appendChild(o); });
    $('#backupRestore').disabled = !(list && list.length);
  }
  const netEls = {};
  function paintNet(teams) {
    const vals = [];
    st && st.teams.forEach((x) => {
      const n = teams[x.id]; const row = document.querySelector('.holder-row[data-team="' + x.id + '"] .net');
      if (!row) return;
      if (!x.connected || !n) { row.textContent = ''; row.className = 'net'; return; }
      if (n.quiet > 5000) { row.textContent = 'tidak merespons'; row.className = 'net weak'; return; }
      if (typeof n.rtt !== 'number') { row.textContent = 'mengukur...'; row.className = 'net'; return; }
      vals.push(n.rtt);
      row.textContent = n.rtt + ' ms';
      row.className = 'net ' + (n.rtt <= 80 ? 'good' : n.rtt <= 200 ? 'mid' : 'weak');
    });
    const sp = $('#netSpread');
    if (sp) sp.textContent = vals.length > 1 ? 'Selisih jeda antar regu: ' + (Math.max.apply(null, vals) - Math.min.apply(null, vals)) + ' ms' + (Math.max.apply(null, vals) - Math.min.apply(null, vals) > 100 ? ' (cukup besar, cek WiFi regu yang lambat)' : '') : '';
  }
  $('#optLock').addEventListener('change', (e) => sock.send({ type: 'setSettings', lockTeams: e.target.checked }));
  $('#optFalse').addEventListener('change', (e) => sock.send({ type: 'setSettings', falseStart: e.target.checked }));
  $('#optTest').addEventListener('change', (e) => sock.send({ type: 'setSettings', testMode: e.target.checked }));

  /* ---------- logo: kecilkan di browser, lalu unggah ---------- */
  function logoMsg(t) { $('#logoMsg').textContent = t || ''; }
  $('#logoPick').addEventListener('click', () => $('#logoFile').click());
  $('#logoFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    logoMsg('Memproses gambar...');
    try {
      const url = URL.createObjectURL(file);
      const img = await new Promise((ok, err) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => err(new Error('Gambar tidak bisa dibaca.')); i.src = url; });
      const max = 512;
      const w0 = img.naturalWidth || img.width || max, h0 = img.naturalHeight || img.height || max;
      const k = Math.min(1, max / Math.max(w0, h0));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
      if (!blob) throw new Error('Gagal mengubah gambar.');
      const r = await fetch('/api/logo', { method: 'POST', headers: { 'x-token': auth.get('operator') || '', 'Content-Type': 'application/octet-stream' }, body: blob });
      const j = await r.json().catch(() => ({}));
      logoMsg(r.ok ? 'Logo tersimpan' : (j.error || 'Gagal mengunggah logo.'));
    } catch (err) {
      logoMsg(err.message || 'Gagal memproses gambar.');
    }
  });
  $('#logoDel').addEventListener('click', async () => {
    try {
      const r = await fetch('/api/logo', { method: 'DELETE', headers: { 'x-token': auth.get('operator') || '' } });
      logoMsg(r.ok ? 'Logo dihapus.' : 'Gagal menghapus logo.');
    } catch (e) { logoMsg('Gagal menghapus logo.'); }
  });

  /* ---------- pesan dari server ---------- */
  function onMessage(msg) {
    switch (msg.type) {
      case 'authOk': auth.set('operator', msg.token); break;
      case 'joined': $('#pin').value = ''; showApp(); if (!built) build(); render(); sock.send({ type: 'listBackups' }); break;
      case 'authError':
        if (msg.code === 'badtoken') { auth.clear('operator'); showLogin('Sesi habis. Masukkan PIN lagi.'); }
        else if (msg.code === 'locked') showLogin('Terlalu banyak PIN salah. Coba lagi dalam ' + msg.seconds + ' detik.');
        else showLogin('PIN salah. Sisa percobaan: ' + msg.left + '.');
        break;
      case 'state': st = msg; applyEvent(msg); render(); break;
      case 'log': case 'logAdd': panels.onMessage(msg); break;
      case 'backups': fillBackups(msg.list); $('#backupMsg').textContent = msg.ok === false ? 'Cadangan gagal dibuat.' : (msg.ok ? 'Cadangan dibuat.' : ''); break;
      case 'restored': $('#backupMsg').textContent = msg.ok ? 'Pemulihan berhasil.' : 'Pemulihan gagal.'; break;
      case 'net': paintNet(msg.teams || {}); break;
      case 'timerEnd': BelAudio.timerEnd(); break;
      case 'winner': BelAudio.winner(st && st.soundPack); break;
      case 'reset': BelAudio.stopSounds(); break;
      default: break;
    }
  }

  sock = new BelSocket({
    onOpen() {
      const token = auth.get('operator');
      if (token) sock.send({ type: 'join', role: 'operator', token });
      else showLogin('');
    },
    onMessage,
    onStatus(s) { paintConnection($('#dot'), $('#connText'), s); paintConnection($('#dotL'), $('#connTextL'), s); },
  });
})();
