/* mode.js - mode terang / gelap. Dimuat di <head> supaya tidak berkedip saat halaman dibuka.
   Pilihan disimpan per perangkat (localStorage). Bawaan: terang. */
(function () {
  'use strict';
  var KEY = 'bel_mode';
  function read() { try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'; } catch (e) { return 'light'; } }
  function apply(v) { document.documentElement.setAttribute('data-mode', v); }
  apply(read());

  function label() { return read() === 'dark' ? 'Mode terang' : 'Mode gelap'; }
  function toggle() {
    var next = read() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (e) { /* abaikan */ }
    apply(next);
    document.querySelectorAll('[data-mode-btn]').forEach(function (b) { b.textContent = label(); });
  }
  window.BelMode = { toggle: toggle, get: read };

  document.addEventListener('DOMContentLoaded', function () {
    if (document.body.classList.contains('team-page')) return; // halaman bel regu dibiarkan bersih
    var host = document.querySelector('.topbar-right') || document.querySelector('.layar-controls') || document.querySelector('.topbar');
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-mode-btn', '');
    b.className = host && host.classList.contains('layar-controls') ? 'chip' : 'chip mode-btn';
    b.title = 'Ganti terang / gelap';
    b.textContent = label();
    b.addEventListener('click', toggle);
    if (host) host.insertBefore(b, host.firstChild);
    else { b.classList.add('mode-fixed'); document.body.appendChild(b); }
  });
})();
