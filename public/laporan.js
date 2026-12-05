/* laporan.js - laporan akhir yang bisa dicetak */
(function () {
  'use strict';
  const { $, auth } = Bel;

  function token() { return auth.get('operator') || auth.get('juri') || ''; }
  function cell(tag, text, cls) { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; }

  function show(text) { const m = $('#msg'); m.textContent = text; m.classList.remove('hidden'); $('#report').classList.add('hidden'); }

  let load = async function load() {
    const t = token();
    if (!t) { show('Buka halaman ini setelah masuk sebagai operator atau juri (masukkan PIN di halaman /operator dulu, lalu buka lagi).'); return; }
    let r;
    try { r = await fetch('/api/laporan', { headers: { 'x-token': t } }); } catch (e) { show('Tidak bisa menyambung ke server.'); return; }
    if (!r.ok) { show('Sesi habis atau tidak punya izin. Masuk lagi lewat halaman operator.'); return; }
    const d = await r.json();
    $('#msg').classList.add('hidden'); $('#report').classList.remove('hidden');
    $('#repName').textContent = d.eventName || 'Bel Cerdas Cermat';
    document.title = 'Laporan - ' + (d.eventName || 'Bel Cerdas Cermat');
    const cur = (d.babak.find((b) => b.id === d.current) || {}).label || '';
    $('#repInfo').textContent = 'Dicetak ' + new Date(d.now).toLocaleString('id-ID') + ' · Babak berjalan: ' + cur + ' · Soal ' + d.soal + (d.testMode ? ' · MODE LATIHAN' : '');
    const logo = $('#repLogo');
    if (d.logo) { logo.src = d.logo; logo.classList.remove('hidden'); } else logo.classList.add('hidden');

    const head = $('#repHead'); head.textContent = '';
    const hr = document.createElement('tr');
    hr.append(cell('th', 'No'), cell('th', 'Regu'));
    d.babak.forEach((b) => hr.appendChild(cell('th', b.label)));
    hr.appendChild(cell('th', 'Total'));
    head.appendChild(hr);

    const body = $('#repBody'); body.textContent = '';
    d.teams.forEach((t) => {
      const tr = document.createElement('tr');
      if (t.rank <= 3 && t.total > 0) tr.className = 'top';
      tr.style.setProperty('--team', t.color);
      tr.appendChild(cell('td', String(t.rank)));
      const nm = document.createElement('td');
      const sw = document.createElement('span'); sw.className = 'swatch';
      nm.append(sw, document.createTextNode(t.name));
      tr.appendChild(nm);
      d.babak.forEach((b) => tr.appendChild(cell('td', String((t.perBabak && t.perBabak[b.id]) || 0))));
      tr.appendChild(cell('td', String(t.total), 'total'));
      body.appendChild(tr);
    });
  };

  $('#printBtn').addEventListener('click', () => window.print());
  $('#refreshBtn').addEventListener('click', load);
  $('#csvBtn').addEventListener('click', async () => {
    const r = await fetch('/api/skor.csv', { headers: { 'x-token': token() } });
    if (!r.ok) return;
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a'); a.href = url; a.download = 'skor-akhir.csv'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('#pngBtn').addEventListener('click', () => {
    const rows = Array.from(document.querySelectorAll('#repBody tr')).map((tr) => Array.from(tr.children).map((c) => c.textContent));
    const heads = Array.from(document.querySelectorAll('#repHead th')).map((c) => c.textContent);
    if (!rows.length) return;
    const W = 1000, rh = 52, top = 130, H = top + rh * (rows.length + 1) + 90;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#1b1d21'; g.textAlign = 'center'; g.font = 'bold 34px sans-serif';
    g.fillText($('#repName').textContent, W / 2, 56);
    g.fillStyle = '#6b7078'; g.font = '16px sans-serif'; g.fillText($('#repInfo').textContent, W / 2, 86);
    const colW = (W - 80 - 90 - 260) / Math.max(1, heads.length - 2);
    const xs = []; let x = 40; xs.push(x); x += 90; xs.push(x); x += 260;
    for (let i = 2; i < heads.length; i++) { xs.push(x); x += colW; }
    const draw = (cells, y, bold, color) => {
      g.fillStyle = color; g.font = (bold ? 'bold ' : '') + '22px sans-serif';
      cells.forEach((t, i) => { if (i < 2) { g.textAlign = 'left'; g.fillText(t, xs[i], y); } else { g.textAlign = 'right'; g.fillText(t, xs[i] + colW - 10, y); } });
    };
    draw(heads, top, true, '#6b7078');
    rows.forEach((r, i) => { const y = top + rh * (i + 1); g.fillStyle = '#e3e5e8'; g.fillRect(40, y - rh + 14, W - 80, 1); draw(r, y, i < 3, '#1b1d21'); });
    g.textAlign = 'center'; g.fillStyle = '#7a7f87'; g.font = '16px sans-serif';
    g.fillText('github.com/rizkysejati · @iky.ikyy_', W / 2, H - 30);
    c.toBlob((b) => {
      const url = URL.createObjectURL(b);
      const a = document.createElement('a'); a.href = url; a.download = 'peringkat.png'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  });
  load();
})();
