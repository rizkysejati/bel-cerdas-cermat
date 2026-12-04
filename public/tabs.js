/* tabs.js - tab navigasi sederhana. Bagian halaman diberi data-tab="nama".
   Bagian tanpa data-tab selalu tampil. Tab terakhir diingat per halaman. */
(function () {
  'use strict';
  // menu "Halaman": tutup kalau klik di luar
  document.addEventListener('click', (e) => {
    document.querySelectorAll('details.nav-menu[open]').forEach((d) => { if (!d.contains(e.target)) d.removeAttribute('open'); });
  });
  const nav = document.getElementById('tabs');
  if (!nav) return;
  const key = 'bel_tab_' + location.pathname.replace(/\W+/g, '_');
  const buttons = Array.from(nav.querySelectorAll('[data-tab]'));
  const sections = Array.from(document.querySelectorAll('main section[data-tab]'));
  let current = null;
  try { current = localStorage.getItem(key); } catch (e) { /* abaikan */ }
  if (!buttons.some((b) => b.dataset.tab === current)) current = buttons[0].dataset.tab;

  function visibleSections(name) {
    return sections.filter((s) => s.dataset.tab === name && !s.classList.contains('hidden'));
  }
  function apply() {
    // sembunyikan tab yang semua isinya disembunyikan (mis. karena izin juri)
    buttons.forEach((b) => { b.classList.toggle('hidden', !sections.some((s) => s.dataset.tab === b.dataset.tab && !s.classList.contains('hidden'))); });
    let cur = current;
    const btn = buttons.find((b) => b.dataset.tab === cur);
    if (!btn || btn.classList.contains('hidden')) {
      const first = buttons.find((b) => !b.classList.contains('hidden'));
      cur = first ? first.dataset.tab : cur;
    }
    buttons.forEach((b) => { const on = b.dataset.tab === cur; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    sections.forEach((s) => s.classList.toggle('tab-off', s.dataset.tab !== cur));
  }
  buttons.forEach((b) => b.addEventListener('click', () => {
    current = b.dataset.tab;
    try { localStorage.setItem(key, current); } catch (e) { /* abaikan */ }
    apply();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));
  const mo = new MutationObserver(apply);
  sections.forEach((s) => mo.observe(s, { attributes: true, attributeFilter: ['class'] }));
  apply();
})();
