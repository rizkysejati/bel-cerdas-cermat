/* index.js - halaman awal: tampilkan IP laptop dan QR tiap regu */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  let info = null;
  let base = '';

  function isIPv4(h) { return /^\d{1,3}(\.\d{1,3}){3}$/.test(h); }

  function render() {
    $('#address').textContent = base;

    Bel.applyEvent(info);
    const grid = $('#teamGrid');
    grid.textContent = '';
    info.teams.forEach((t) => {
      const url = base + '/regu/' + t.id;
      const card = document.createElement('div');
      card.className = 'qr-card';
      card.style.setProperty('--team', t.color);

      const title = document.createElement('div');
      title.className = 'qr-title';
      title.textContent = t.name;

      const box = document.createElement('div');
      box.className = 'qr-box';
      box.innerHTML = QR.svg(url); // svg dibuat oleh qr.js (hanya angka), aman

      const link = document.createElement('a');
      link.className = 'url';
      link.href = '/regu/' + t.id;
      link.textContent = url.replace('http://', '');

      card.append(title, box, link);
      grid.appendChild(card);
    });

    const juriUrl = base + '/juri';
    $('#juriQr').innerHTML = QR.svg(juriUrl);
    $('#juriUrl').textContent = juriUrl.replace('http://', '');
    const skorUrl = base + '/skor';
    $('#skorQr').innerHTML = QR.svg(skorUrl);
    $('#skorUrl').textContent = skorUrl.replace('http://', '');
  }

  async function init() {
    try {
      const r = await fetch('/api/info', { cache: 'no-store' });
      info = await r.json();
    } catch (e) {
      $('#address').textContent = 'Gagal memuat. Pastikan server masih berjalan.';
      return;
    }

    // daftar alamat: dari server, plus alamat yang sedang dipakai browser (jika berupa IP)
    const addrs = info.ips.map((i) => ({ ip: i.address, label: i.address + ' (' + i.name + ')' }));
    if (isIPv4(location.hostname) && !addrs.some((a) => a.ip === location.hostname)) {
      addrs.unshift({ ip: location.hostname, label: location.hostname });
    }
    if (isIPv4(location.hostname)) { // pakai IP yang sedang dipakai browser sebagai pilihan awal
      const i = addrs.findIndex((a) => a.ip === location.hostname);
      if (i > 0) addrs.unshift(addrs.splice(i, 1)[0]);
    }

    if (addrs.length === 0) {
      $('#ipWarn').classList.remove('hidden');
      base = location.origin; // mis. http://localhost:3000 (hanya cocok untuk tes di laptop ini)
    } else {
      const portPart = ':' + info.port;
      const makeBase = (ip) => 'http://' + ip + (info.port === 80 ? '' : portPart);
      base = makeBase(addrs[0].ip);
      if (addrs.length > 1) {
        const sel = $('#ipSelect');
        sel.classList.remove('hidden');
        addrs.forEach((a, i) => {
          const o = document.createElement('option');
          o.value = String(i); o.textContent = a.label;
          sel.appendChild(o);
        });
        sel.addEventListener('change', () => { base = makeBase(addrs[Number(sel.value)].ip); render(); });
      }
    }
    render();
  }

  $('#copyBtn').addEventListener('click', async () => {
    const btn = $('#copyBtn');
    try { await navigator.clipboard.writeText(base); btn.textContent = 'Tersalin ✓'; }
    catch (e) { btn.textContent = 'Salin manual dari layar'; }
    setTimeout(() => { btn.textContent = 'Salin alamat'; }, 1800);
  });

  init();
})();
