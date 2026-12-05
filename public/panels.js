/* panels.js - panel skor, babak/soal, timer, riwayat, urungkan + tombol pintas.
   Dipakai bersama oleh panel juri dan panel operator.
   Pemakaian: const P = BelPanels.create({ role, send, perm, token }); P.update(st); P.onMessage(msg); */
(function () {
  'use strict';
  const { $, clock, fmtClock, BABAK_LABEL, inkFor } = Bel;

  const ACTION_LABEL = {
    bel_buka: 'Bel dibuka', bel_tutup: 'Bel ditutup', reset: 'Reset ronde', menang: 'Pemenang bel', salah_start: 'Salah start',
    benar: 'Jawaban benar', salah: 'Jawaban salah', rebutan_benar: 'Rebutan benar', rebutan_salah: 'Rebutan salah',
    skor: 'Ubah skor', reset_skor: 'Reset skor', reset_semua: 'Reset semua', soal: 'Ganti soal/babak',
    timer_mulai: 'Timer mulai', timer_lanjut: 'Timer lanjut', timer_jeda: 'Timer jeda', timer_ulang: 'Timer diulang', timer_habis: 'Timer habis',
    pengaturan: 'Pengaturan', undo: 'Urungkan',
  };
  const TIMER_CHIPS = [10, 20, 30, 60, 90];

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function btn(text, cls, onClick) {
    const b = el('button', 'btn ' + cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* abaikan */ } }
  const signed = (n) => (n > 0 ? '+' + n : String(n));
  const pad = (n) => String(n).padStart(2, '0');
  function fmtTime(ms) { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }

  function create(opts) {
    const { role, send, perm } = opts;
    let st = null;
    let sigScore = '';
    let sigRound = '';
    let sigTimer = '';
    let logLoaded = false;
    let logEntries = [];
    let lastTimerState = null;
    const rows = {};

    /* ---------- urungkan ---------- */
    function paintUndo() {
      const box = $('#undoBar');
      if (!box) return;
      const u = st.undo;
      const ok = !!u && perm(u.perm);
      let b = box.querySelector('button');
      if (!b) {
        b = btn('', 'btn-soft', () => send({ type: 'undo' }));
        b.id = 'undoBtn';
        box.appendChild(b);
      }
      b.disabled = !ok;
      b.textContent = u ? 'Urungkan: ' + u.label : 'Belum ada yang bisa diurungkan';
      b.title = 'Tombol pintas: U atau Ctrl+Z';
    }

    /* ---------- skor ---------- */
    function paintScores() {
      const box = $('#scorePanel');
      if (!box) return;
      const quick = perm('benarSalah');
      const manual = perm('skor');
      box.closest('section').classList.toggle('hidden', !quick && !manual);
      const r = st.rules;
      const sig = JSON.stringify([st.teams.map((t) => [t.id, t.name, t.color]), r, quick, manual]);
      if (sig !== sigScore) {
        sigScore = sig;
        box.textContent = '';
        Object.keys(rows).forEach((k) => delete rows[k]);
        st.teams.forEach((t) => {
          const row = el('div', 'score-row');
          row.style.setProperty('--team', t.color);
          row.style.setProperty('--on-team', inkFor(t.color));
          const head = el('div', 'score-head');
          const name = el('span', 'score-name', t.name);
          const val = el('span', 'score-val', '0');
          head.append(el('span', 'swatch'), name, val);
          row.appendChild(head);
          if (quick) {
            const q = el('div', 'score-quick');
            q.append(
              btn('Benar +' + r.correct, 'btn-good', () => { buzz(); send({ type: 'score', team: t.id, kind: 'correct' }); }),
              btn('Salah −' + r.wrong, 'btn-bad', () => { buzz(); send({ type: 'score', team: t.id, kind: 'wrong' }); }),
              btn('Rebutan benar +' + r.stealCorrect, 'btn-good btn-alt', () => { buzz(); send({ type: 'score', team: t.id, kind: 'stealCorrect' }); }),
              btn('Rebutan salah −' + r.stealWrong, 'btn-bad btn-alt', () => { buzz(); send({ type: 'score', team: t.id, kind: 'stealWrong' }); })
            );
            row.appendChild(q);
          }
          if (manual) {
            const m = el('div', 'score-manual');
            [[-5, '−5'], [-1, '−1'], [1, '+1'], [5, '+5']].forEach(([d, label]) => m.appendChild(btn(label, 'btn-soft btn-mini', () => send({ type: 'adjustScore', team: t.id, delta: d }))));
            m.appendChild(btn('Isi angka', 'btn-soft btn-mini', async () => {
              const cur = (st.scores && st.scores[t.id]) || 0;
              const n = await Bel.dialog.number({ title: 'Skor ' + t.name, text: 'Ketik skor baru (bilangan bulat).', value: cur, });
              if (n !== null) send({ type: 'setScore', team: t.id, value: n });
            }));
            row.appendChild(m);
          }
          rows[t.id] = { row, val };
          box.appendChild(row);
        });
      }
      const max = Math.max(...st.teams.map((t) => (st.scores && st.scores[t.id]) || 0));
      st.teams.forEach((t) => {
        const o = rows[t.id];
        if (!o) return;
        const v = (st.scores && st.scores[t.id]) || 0;
        if (o.val.textContent !== String(v)) {
          o.val.textContent = String(v);
          o.val.classList.remove('bump'); void o.val.offsetWidth; o.val.classList.add('bump');
        }
        o.row.classList.toggle('is-winner', st.winner === t.id);
        o.row.classList.toggle('is-leader', max > 0 && v === max);
      });
    }

    /* ---------- babak & soal ---------- */
    function paintRound() {
      const box = $('#roundPanel');
      if (!box) return;
      const can = perm('soal');
      const canReset = perm('reset');
      const sig = JSON.stringify([can, role, canReset]);
      if (sig !== sigRound) {
        sigRound = sig;
        box.textContent = '';
        const babakRow = el('div', 'round-row');
        babakRow.appendChild(el('span', 'field-label', 'Babak'));
        if (role === 'operator') {
          const sel = el('select', 'select');
          sel.id = 'babakSel';
          Object.keys(BABAK_LABEL).forEach((k) => { const o = el('option', '', BABAK_LABEL[k]); o.value = k; sel.appendChild(o); });
          sel.addEventListener('change', () => send({ type: 'setRound', babak: sel.value }));
          babakRow.appendChild(sel);
        } else {
          babakRow.appendChild(el('b', '', '')).id = 'babakTxt';
        }
        const soalRow = el('div', 'round-row');
        soalRow.appendChild(el('span', 'field-label', 'Soal'));
        const prev = btn('Mundur', 'btn-soft btn-mini', () => send({ type: 'setRound', soalDelta: -1 }));
        const num = el('span', 'soal-num', '1'); num.id = 'soalNum';
        const next = btn('Soal berikutnya', 'btn-primary btn-mini', () => send({ type: 'setRound', soalDelta: 1 }));
        prev.disabled = !can; next.disabled = !can;
        soalRow.append(prev, num, next);
        box.append(babakRow, soalRow);
        const wl = el('div', 'wrong-line hidden'); wl.id = 'wrongLine';
        const wt = el('span', 'small', ''); wt.id = 'wrongTxt';
        const wb = btn('Buka kunci', 'btn-soft btn-mini', () => send({ type: 'clearWrong' }));
        wb.disabled = !canReset;
        wl.append(wt, wb);
        box.appendChild(wl);
        if (!can) box.appendChild(el('p', 'muted small', 'Ganti soal tidak diizinkan untuk juri.'));
      }
      const sel = $('#babakSel');
      if (sel) sel.value = st.babak;
      const bt = $('#babakTxt');
      if (bt) bt.textContent = BABAK_LABEL[st.babak] || st.babak;
      $('#soalNum').textContent = String(st.soal);
      const wrong = (st.wrongTeams || []).map((id) => { const t = st.teams.find((x) => x.id === id); return t ? t.name : id; });
      const wlEl = $('#wrongLine');
      if (wlEl) { wlEl.classList.toggle('hidden', !wrong.length); $('#wrongTxt').textContent = 'Terkunci di soal ini: ' + wrong.join(', '); }
    }

    /* ---------- timer ---------- */
    function paintTimer() {
      const box = $('#timerPanel');
      if (!box) return;
      const can = perm('timer');
      const sig = JSON.stringify([can, st.timer.seconds]);
      if (sig !== sigTimer) {
        sigTimer = sig;
        box.textContent = '';
        const digits = el('div', 'timer-panel-digits', '00:00'); digits.id = 'tpDigits';
        const main = btn('Mulai', 'btn-open', () => {
          const s = st.timer.state;
          if (s === 'running') send({ type: 'pauseTimer' });
          else if (s === 'paused') send({ type: 'startTimer' });
          else send({ type: 'startTimer', seconds: st.timer.seconds });
        });
        main.id = 'tpMain';
        const reset = btn('Ulang', 'btn-soft', () => send({ type: 'resetTimer' }));
        const chips = el('div', 'timer-chips');
        TIMER_CHIPS.forEach((s) => chips.appendChild(btn(s + ' dtk', 'btn-soft btn-mini', () => send({ type: 'startTimer', seconds: s }))));
        const ctl = el('div', 'timer-ctl');
        ctl.append(main, reset);
        box.append(digits);
        if (can) box.append(ctl, el('div', 'field-label', 'Mulai langsung dengan durasi'), chips);
        else box.appendChild(el('p', 'muted small', 'Timer dikendalikan operator.'));
      }
      const t = st.timer;
      const main = $('#tpMain');
      if (main) {
        main.textContent = t.state === 'running' ? 'Jeda' : t.state === 'paused' ? 'Lanjut' : 'Mulai ' + t.seconds + ' dtk';
        main.classList.toggle('btn-open', t.state !== 'running');
        main.classList.toggle('btn-close', t.state === 'running');
      }
      paintTimerDigits();
    }
    function paintTimerDigits() {
      const d = $('#tpDigits');
      if (!d || !st) return;
      const ms = clock.remaining(st.timer);
      d.textContent = st.timer.state === 'finished' ? 'WAKTU HABIS' : fmtClock(ms);
      d.dataset.state = st.timer.state;
      d.classList.toggle('warn', st.timer.state === 'running' && ms <= 10000);
    }
    setInterval(paintTimerDigits, 200);

    /* ---------- riwayat ---------- */
    function renderLog() {
      const list = $('#logList');
      if (!list) return;
      list.textContent = '';
      if (!logEntries.length) { list.appendChild(el('li', 'muted small', 'Belum ada kejadian.')); return; }
      logEntries.slice().reverse().slice(0, 200).forEach((e) => {
        const li = el('li', 'log-item');
        li.append(
          el('span', 'log-time', fmtTime(e.t)),
          el('span', 'log-ctx', (BABAK_LABEL[e.babak] || e.babak) + ' · S' + e.soal),
          el('b', 'log-act', ACTION_LABEL[e.action] || e.action),
          el('span', 'log-detail', (e.detail ? e.detail + ' ' : '') + '— ' + e.actor)
        );
        list.appendChild(li);
      });
    }
    function paintHistory() {
      const box = $('#historyPanel');
      if (!box) return;
      const can = perm('riwayat');
      box.closest('section').classList.toggle('hidden', !can);
      if (can && !logLoaded && !box.dataset.asked) { box.dataset.asked = '1'; send({ type: 'getLog' }); }
      if (!can) { logLoaded = false; delete box.dataset.asked; }
    }
    async function download(url, filename) {
      try {
        const r = await fetch(url, { headers: { 'x-token': opts.token() || '' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const blob = await r.blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      } catch (e) { Bel.dialog.alert({ title: 'Gagal mengunduh', text: 'Coba lagi, atau pastikan Anda masih login.' }); }
    }
    const dl = $('#dlLog'); if (dl) dl.addEventListener('click', () => download('/api/riwayat.csv', 'riwayat-lomba.csv'));
    const ds = $('#dlScore'); if (ds) ds.addEventListener('click', () => download('/api/skor.csv', 'skor-akhir.csv'));

    /* ---------- tombol pintas ---------- */
    document.addEventListener('keydown', (e) => {
      if (!st || e.altKey || e.metaKey || document.querySelector('.dlg-back')) return;
      const tag = (e.target && e.target.tagName) || '';
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag) || (e.target && e.target.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey && k === 'z') { e.preventDefault(); send({ type: 'undo' }); return; }
      if (e.ctrlKey) return;
      if (e.key === ' ' || e.code === 'Space') {
        if (perm('reset')) { e.preventDefault(); send({ type: 'reset' }); }
      } else if (k === 'l') {
        if (perm('bukaTutup')) { e.preventDefault(); send({ type: st.open ? 'lock' : 'unlock' }); }
      } else if (k === 'u') {
        send({ type: 'undo' });
      }
    });

    return {
      update(s) {
        st = s;
        clock.sync(s);
        paintUndo(); paintScores(); paintRound(); paintTimer(); paintHistory();
        // bunyi "waktu habis" dilakukan oleh halaman yang punya audio (lihat onMessage 'timerEnd')
        lastTimerState = s.timer.state;
      },
      onMessage(msg) {
        if (msg.type === 'log') { logEntries = msg.entries || []; logLoaded = true; renderLog(); }
        else if (msg.type === 'logAdd') { if (logLoaded) { logEntries.push(msg.entry); if (logEntries.length > 600) logEntries.shift(); renderLog(); } }
      },
      get lastTimerState() { return lastTimerState; },
    };
  }

  window.BelPanels = { create, ACTION_LABEL };
})();
