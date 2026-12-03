# 🔔 Bel Cerdas Cermat

Aplikasi bel untuk lomba cerdas cermat / OSN. Satu laptop menjalankan server, lalu HP peserta, laptop juri, dan proyektor membuka alamat laptop itu lewat browser. **Regu yang menekan bel paling dulu menang**, tombol regu lain langsung terkunci.

Jalan **offline** di jaringan lokal (WiFi / hotspot), tanpa internet dan tanpa `npm install`.

> Status: **Tahap 1 (inti bel)** dan **Tahap 2 (PIN, operator, izin juri, layar penonton, false start)** selesai. Tahap 3 (skor, timer, log, ekspor) menyusul. README lengkap akan ditulis di akhir Tahap 3.

## Fitur Tahap 1

- Halaman awal dengan alamat IP laptop dan QR code tiap regu (3 regu: A, B, C)
- Bel besar di HP peserta (`/regu/A`, `/regu/B`, `/regu/C`) dengan status SIAP / TERKUNCI / MENANG / BEL DITUTUP
- Getar, bunyi, indikator koneksi + ping, sambung ulang otomatis, satu HP satu regu
- Panel juri sederhana (`/juri`): RESET, BUKA/TUTUP BEL, lihat pemenang
- Pemenang ditentukan **server** berdasarkan urutan pesan tiba, bukan jam HP
- Status tersimpan otomatis ke `data/state.json`
- Suara pemenang dari `public/sounds/buzzer.mp3`

## Fitur Tahap 2

- **PIN** terpisah untuk operator dan juri (diatur di `config.json`)
- **/operator**: nama acara, logo, tema warna, jumlah regu 3-6, nama dan warna regu, reset semua, mode tes
- **Izin juri**: operator mencentang fitur yang boleh dipakai juri; yang tidak dicentang disembunyikan (dan ditolak server). Boleh lebih dari satu juri
- **/layar** (dan `/layar/2`, `/layar/3`, ...): layar penonton tanpa kontrol, layar penuh, mode kontras tinggi. Tampilan tiap layar dipilih operator: papan skor, pemenang bel, timer besar, atau gabungan. Saat ada pemenang, semua layar otomatis menampilkan pemenang
- **False start** (opsional): menekan sebelum bel dibuka mengunci regu itu sampai ronde di-reset
- Papan skor dan timer di layar sudah ada tempatnya, tetapi isinya (skor/timer) baru bisa diatur di Tahap 3

## PIN dan cara mengganti

Saat server pertama kali dijalankan, file `config.json` dibuat otomatis:

```json
{
  "operatorPin": "1234",
  "juriPin": "5678"
}
```

Untuk mengganti PIN: buka `config.json` dengan Notepad, ubah angkanya (4-12 huruf/angka, dalam tanda kutip), simpan, lalu **jalankan ulang server** (Ctrl+C, lalu `node server.js`). `config.json` tidak ikut diunggah ke GitHub.

Setelah 5 kali salah PIN, perangkat itu dikunci 30 detik. Login berlaku 12 jam atau sampai server dimatikan.

## Hak akses

| Halaman | Perlu PIN | Bisa apa |
|---|---|---|
| `/regu/A` ... | tidak | menekan bel regunya |
| `/layar` | tidak | hanya melihat |
| `/juri` | PIN juri | buka/tutup bel dan reset ronde (sesuai izin dari operator) |
| `/operator` | PIN operator | semuanya, termasuk mengatur izin juri dan layar |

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
4. Buka `localhost:3000/operator` (PIN `1234`) dan `localhost:3000/layar` untuk mencoba Tahap 2.

## Struktur proyek

```
server.js            server HTTP + WebSocket (tanpa library luar)
package.json
config.json          PIN operator dan juri (dibuat otomatis, tidak masuk Git)
data/state.json      status tersimpan (dibuat otomatis, tidak masuk Git)
data/logo.*          logo acara yang diunggah operator
public/
  index.html/.js     halaman awal: IP + QR
  team.html/.js      bel di HP peserta
  juri.html/.js      panel juri (login PIN)
  operator.html/.js  panel operator (login PIN)
  layar.html/.js     layar penonton
  shared.js          koneksi WebSocket, suara, pengaturan kecil
  qr.js              pembuat QR code (tanpa internet)
  style.css          tampilan
  sounds/buzzer.mp3  suara pemenang
```

## Masalah umum

- **HP tidak bisa membuka alamat:** pastikan HP dan laptop di WiFi yang sama, dan izinkan Node.js di firewall laptop saat diminta.
- **Suara tidak bunyi:** ketuk layar satu kali dulu (aturan browser, terutama di iPhone), dan cek tombol mute.
- **Port sudah dipakai:** jalankan dengan port lain (lihat di atas).
