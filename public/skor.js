/* skor.js - halaman penonton di HP: hanya melihat skor, status bel, dan timer */
(function () {
  'use strict';
  const { $, BelSocket, paintConnection, applyEvent, inkFor, clock, fmtClock, BABAK_LABEL } = Bel;
  let st = null;
  let sock = null;
  const prev = {};

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function render() {
    if (!st) return;
    $('#roundInfo').textContent = BABAK_LABEL[st.babak] + ' · Soal ' + st.soal;

    const card = $('#status');
    const w = st.winner ? st.teams.find((t) => t.id === st.winner) : null;
    card.style.removeProperty('--team');
    if (w) {
      card.dataset.mode = 'winner';
      card.style.setProperty('--team', w.color);
      card.style.setProperty('--on-team', inkFor(w.color));
      $('#statusMain').textContent = w.name.toUpperCase();
      $('#statusSub').textContent = 'Tercepat menekan bel';
    } else if (st.open) {
      card.dataset.mode = 'open';
      $('#statusMain').textContent = 'BEL TERBUKA';
      const wt = (st.wrongTeams || []).map((id) => { const t = st.teams.find((x) => x.id === id); return t ? t.name : id; });
      $('#statusSub').textContent = wt.length ? 'Rebutan! ' + wt.join(', ') + ' sudah salah' : 'Siapa yang tercepat?';
    } else {
      card.dataset.mode = 'closed';
      $('#statusMain').textContent = 'BEL DITUTUP';
      $('#statusSub').textContent = 'Menunggu soal';
    }

    const list = $('#rank');
    list.textContent = '';
    const sorted = st.teams.map((t) => ({ t, v: (st.scores && st.scores[t.id]) || 0 })).sort((a, b) => b.v - a.v);
    let rank = 0, last = null;
    sorted.forEach((o, i) => {
      if (o.v !== last) { rank = i + 1; last = o.v; }
      const li = el('li', 'rank-item' + (rank === 1 && o.v > 0 ? ' is-leader' : ''));
      li.style.setProperty('--team', o.t.color);
      li.append(el('span', 'rank-no', String(rank)), el('span', 'swatch'), el('span', 'rank-name', o.t.name), el('b', 'rank-score', String(o.v)));
      if (prev[o.t.id] !== undefined && prev[o.t.id] !== o.v) li.classList.add('bump');
      prev[o.t.id] = o.v;
      list.appendChild(li);
    });
    tick();
  }

  function tick() {
    if (!st) return;
    const t = st.timer;
    const box = $('#timerCard');
    box.classList.toggle('hidden', t.state === 'idle');
    const ms = clock.remaining(t);
    const d = $('#timerDigits');
    d.textContent = t.state === 'finished' ? 'WAKTU HABIS' : fmtClock(ms);
    d.dataset.state = t.state;
    d.classList.toggle('warn', t.state === 'running' && ms <= 10000);
  }
  setInterval(tick, 250);

  sock = new BelSocket({
    onOpen() { sock.send({ type: 'join', role: 'penonton' }); },
    onMessage(msg) { if (msg.type === 'state') { st = msg; clock.sync(msg); applyEvent(msg); render(); } },
    onStatus(s) { paintConnection($('#dot'), $('#connText'), s); },
  });
})();
