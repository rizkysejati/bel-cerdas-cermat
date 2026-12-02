# 🔔 Bel Cerdas Cermat

Aplikasi bel untuk lomba cerdas cermat / OSN. Satu laptop menjalankan server, lalu HP peserta, laptop juri, dan proyektor membuka alamat laptop itu lewat browser. **Regu yang menekan bel paling dulu menang**, tombol regu lain langsung terkunci.

Jalan **offline** di jaringan lokal (WiFi / hotspot), tanpa internet dan tanpa `npm install`.

> Status: **Tahap 1 (inti bel)** selesai. Tahap 2 (PIN, operator, izin juri, layar penonton) dan Tahap 3 (skor, timer, log, ekspor) menyusul. README lengkap akan ditulis di akhir Tahap 3.

## Fitur Tahap 1

- Halaman awal dengan alamat IP laptop dan QR code tiap regu (3 regu: A, B, C)
- Bel besar di HP peserta (`/regu/A`, `/regu/B`, `/regu/C`) dengan status SIAP / TERKUNCI / MENANG / BEL DITUTUP
- Getar, bunyi, indikator koneksi + ping, sambung ulang otomatis, satu HP satu regu
- Panel juri sederhana (`/juri`): RESET, BUKA/TUTUP BEL, lihat pemenang
- Pemenang ditentukan **server** berdasarkan urutan pesan tiba, bukan jam HP
- Status tersimpan otomatis ke `data/state.json`
- Suara pemenang dari `public/sounds/buzzer.mp3`

## Cara menjalankan

1. Pasang [Node.js](https://nodejs.org) (versi LTS, minimal 16).
2. Buka terminal di folder proyek ini, lalu jalankan:
   ```
   node server.js
   ```
3. Terminal menampilkan alamat seperti `http://192.168.1.5:3000/`. Buka alamat itu di laptop.
4. HP peserta scan QR regunya. Laptop juri membuka `/juri`.

Semua perangkat harus tersambung ke WiFi atau hotspot yang sama.

Untuk memakai port lain: `PORT=3001 node server.js` (Windows PowerShell: `$env:PORT=3001; node server.js`).

## Cara tes cepat di satu laptop

1. Buka `localhost:3000/regu/A`, `/regu/B`, `/regu/C`, dan `/juri` di tab terpisah.
2. Di tab juri klik **BUKA BEL**, lalu klik bel di salah satu tab regu.
3. Regu itu MENANG, regu lain TERKUNCI. Klik **RESET** untuk ronde berikutnya.

## Struktur proyek

```
server.js            server HTTP + WebSocket (tanpa library luar)
package.json
data/state.json      status tersimpan (dibuat otomatis, tidak masuk Git)
public/
  index.html/.js     halaman awal: IP + QR
  team.html/.js      bel di HP peserta
  juri.html/.js      panel juri
  shared.js          koneksi WebSocket, suara, pengaturan kecil
  qr.js              pembuat QR code (tanpa internet)
  style.css          tampilan
  sounds/buzzer.mp3  suara pemenang
```

## Masalah umum

- **HP tidak bisa membuka alamat:** pastikan HP dan laptop di WiFi yang sama, dan izinkan Node.js di firewall laptop saat diminta.
- **Suara tidak bunyi:** ketuk layar satu kali dulu (aturan browser, terutama di iPhone), dan cek tombol mute.
- **Port sudah dipakai:** jalankan dengan port lain (lihat di atas).
