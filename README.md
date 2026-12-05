# 🔔 Bel Cerdas Cermat

Aplikasi bel (buzzer) untuk lomba cerdas cermat / OSN. Jalan **offline** di jaringan lokal (WiFi / hotspot HP), tanpa internet. Setiap regu memakai HP sebagai tombol bel, **server yang menentukan pemenang** berdasarkan urutan pesan yang tiba lebih dulu.

## Fitur
- Bel per regu (3-6 regu) + suara pemenang (buzzer / bel / sirine) + false start
- Skor per regu: tombol cepat Benar / Salah / Rebutan, tambah-kurang manual, aturan skor bisa diatur
- Babak (penyisihan, semifinal, final) dan nomor soal
- Timer hitung mundur (bunyi saat habis, bisa otomatis jalan setelah ada pemenang)
- Layar penonton (proyektor) + halaman `/skor` untuk HP penonton
- Riwayat kejadian + unduh CSV, urungkan (undo), tombol pintas
- Mode terang / gelap (tombol di pojok atas tiap halaman, di layar penonton tekan **D**). Pilihan disimpan per perangkat
- Panel operator dan juri memakai tab supaya tidak panjang ke bawah
- Semua tersimpan otomatis di `data/` (aman kalau server mati mendadak)

## Arsitektur singkat
```
HP regu / juri / operator / layar  <--WebSocket-->  server.js (Node.js)  -->  data/state.json, data/log.json
```
- `server.js`: server HTTP + WebSocket tanpa library tambahan (tidak perlu `npm install` yang berat).
- `public/`: halaman web (HTML/CSS/JS biasa). `shared.js` = koneksi & suara, `panels.js` = panel skor/timer/riwayat.
- `config.json`: PIN (dibuat otomatis, tidak ikut GitHub).

## Halaman dan hak akses
| Halaman | Alamat | PIN | Fungsi |
|---|---|---|---|
| Awal + QR | `/` | - | Alamat server dan QR tiap regu |
| Regu | `/regu/A` | - | Tombol bel |
| Layar | `/layar`, `/layar/2`... | - | Tampilan proyektor (hanya melihat) |
| Skor penonton | `/skor` | - | Skor di HP penonton (hanya melihat) |
| Juri | `/juri` | PIN juri | Sesuai izin dari operator |
| Operator | `/operator` | PIN operator | Semua fitur + pengaturan |

| Fitur | Operator | Juri |
|---|---|---|
| Buka/tutup bel | ✔ | izin `bukaTutup` |
| Reset ronde | ✔ | izin `reset` |
| Tombol Benar/Salah/Rebutan | ✔ | izin `benarSalah` |
| Ubah skor manual | ✔ | izin `skor` |
| Timer | ✔ | izin `timer` |
| Ganti soal | ✔ | izin `soal` |
| Ganti babak | ✔ | ✘ |
| Riwayat + CSV | ✔ | izin `riwayat` |
| Aturan skor, suara, regu, tema, logo, izin, reset semua | ✔ | ✘ |

Izin juri diatur operator di kartu **Izin juri**. Penonton dan layar tidak bisa mengubah apa pun.

## Instalasi
1. Pasang **Node.js** (versi 18 ke atas) dari https://nodejs.org lalu cek: `node -v`
2. Buka terminal di folder proyek, lalu:
```
npm install
node server.js
```
(`npm install` aman dijalankan; proyek ini tidak punya dependensi. `npm start` juga bisa.)

## Mencari IP laptop dan menyambungkan HP
1. Satu jaringan: laptop dan semua HP harus di WiFi yang sama, atau HP-HP tersambung ke **hotspot** laptop/HP panitia.
2. Jalankan server: alamat seperti `http://192.168.1.10:3000` tampil di terminal.
3. Buka alamat itu di laptop, lalu peserta **scan QR** sesuai regu masing-masing.
4. Jika IP tidak muncul: Windows `ipconfig` (cari IPv4), Mac `ipconfig getifaddr en0`.

## Firewall
- **Windows**: saat pertama kali muncul jendela "Windows Defender Firewall", centang **Private networks** lalu *Allow access*. Jika terlewat: Windows Security → Firewall → *Allow an app* → pilih Node.js.
- **Mac**: System Settings → Network → Firewall → izinkan *node* menerima koneksi masuk.
- Jaringan WiFi dicap "Public" di Windows sering memblokir; ubah ke **Private**.

## PIN bawaan dan cara mengganti
Saat pertama dijalankan dibuat `config.json`:
```
{ "operatorPin": "1234", "juriPin": "5678" }
```
Ganti dengan 4-12 huruf/angka, simpan, lalu jalankan ulang server. **Ganti sebelum lomba.** 5 kali salah PIN = terkunci 30 detik.

## Aturan menjawab, cadangan, dan laporan

- **Kunci regu setelah salah** (bawaan aktif): regu yang dinilai salah tidak bisa menekan bel lagi di soal yang sama. Kunci terbuka otomatis saat ganti soal, atau manual lewat tombol **Buka kunci** di tab Lomba.
- **Rebutan otomatis** (bawaan mati, nyalakan di tab Aturan): kalau pemenang bel dinilai salah, bel langsung dibuka lagi untuk regu lain. Kalau timer otomatis aktif, timer ikut mulai lagi. Semua bisa diurungkan.
- **Cadangan**: skor dan riwayat disalin otomatis tiap 5 menit (kalau ada perubahan) ke folder `data/backup/`, disimpan 30 terakhir. Di tab Aturan ada tombol **Cadangkan sekarang** dan **Pulihkan**. Pulihkan akan mencadangkan keadaan sekarang dulu.
- **Kualitas koneksi**: di tab Layar & Info, tiap regu menampilkan jeda (ms) HP-nya. Hijau sampai 80 ms, kuning sampai 200 ms, merah di atas itu. Kalau selisih antar regu besar, cek WiFi regu yang lambat supaya adil.
- **Laporan akhir**: buka `/laporan` (setelah masuk sebagai operator atau juri). Isinya peringkat dengan skor per babak, bisa dicetak atau disimpan jadi PDF, dan CSV-nya bisa diunduh.

## Watermark

Semua halaman menampilkan "Dibuat oleh Rizky Dwi Karunia Sejati" dengan link GitHub dan Instagram di bagian bawah, termasuk saat dicetak/PDF. Gambar peringkat (PNG) dari halaman /laporan diberi tulisan `github.com/rizkysejati · @iky.ikyy_`. Untuk mengubahnya, edit fungsi `addCredit` di `public/shared.js`.

## Keamanan: orang iseng
- `/operator` dan `/juri` dilindungi PIN yang dicek di server, jadi link yang kelihatan tidak membuat siapa pun bisa masuk.
- Halaman regu tidak pakai PIN (cukup scan QR). Karena itu ada **Kunci regu** (bawaan aktif, di tab Aturan): HP regu yang sedang tersambung tidak bisa direbut HP lain.
- Kalau HP asli regu tidak bisa masuk karena sudah dipakai orang lain: operator buka tab **Layar & Info**, tekan **Lepas HP** (atau **Lepas & blokir** untuk menolak HP itu 10 menit), lalu HP asli masuk lagi.
- Saran: sebelum lomba mulai, pastikan semua regu berstatus "HP tersambung" di tab Layar & Info, lalu biarkan Kunci regu aktif. Jangan tampilkan halaman awal (QR) ke peserta setelah semua tersambung.
- Layar dan halaman skor hanya bisa melihat, tidak bisa mengubah apa pun.

## Alur lomba
`RESET` → `BUKA BEL` → regu menekan → pemenang → beri nilai (Benar/Salah) → `Soal berikutnya` → `RESET`.
Tombol pintas (juri/operator): **Spasi** reset ronde · **L** buka/tutup bel · **U** atau **Ctrl+Z** urungkan.
Tombol pintas layar penonton: **F** layar penuh · **C** kontras tinggi · **D** terang/gelap.

## Riwayat dan CSV
Semua aksi tercatat (waktu, babak, soal, aksi, pelaku). Unduh lewat tombol **Riwayat (CSV)** dan **Skor akhir (CSV)**. Pemisah memakai titik koma (`;`) dan ada BOM, jadi langsung rapi di Excel Indonesia.

## Masalah umum
- **HP tidak bisa membuka alamat**: cek satu WiFi yang sama, firewall (di atas), jangan pakai `localhost` di HP, dan matikan "client isolation / AP isolation" di router (WiFi sekolah sering menyalakannya; pakai hotspot HP saja).
- **Suara tidak bunyi di iPhone**: ketuk layar sekali dulu, pastikan tombol silent/mute fisik mati dan tombol suara di halaman tidak "mati". Safari butuh sentuhan pertama untuk mengaktifkan audio.
- **Suara tidak bunyi di layar/laptop**: klik halaman sekali; cek volume.
- **Regu "dipakai di perangkat lain"**: satu regu hanya satu HP. Tutup halaman di HP lama atau pilih ambil alih.
- **Port 3000 terpakai**: `PORT=3001 node server.js` (Mac) atau `$env:PORT=3001; node server.js` (PowerShell).
- **Skor/tombol juri hilang**: operator belum mencentang izinnya di kartu *Izin juri*.

## Rencana sambungan Arduino (belum dibuat)
Server sudah menyisakan titik sambung: perangkat keras (Arduino/ESP) bisa dijembatani lewat skrip kecil di laptop yang membaca port serial lalu terhubung ke WebSocket `/ws`, kirim `{"type":"join","role":"bridge","pin":"..."}` lalu setiap tombol fisik mengirim `{"type":"press","team":"A","source":"hardware"}`. Server tetap menentukan pemenang dari urutan tiba, sehingga logikanya sama dengan HP. Untuk versi nirkabel (ESP-NOW), satu ESP penerima dicolok ke laptop sebagai jembatan serial. Peran `bridge` belum aktif; ini baru rancangan.

## Online (opsional)
Aplikasi ini memakai server Node.js dengan WebSocket, jadi **tidak cocok untuk Vercel** biasa. Untuk online perlu layanan yang mendukung server Node terus-menerus (mis. Render, Railway, Fly.io) dan sebaiknya HTTPS. Untuk lomba, mode offline lebih stabil.

## Git
```
git add .
git commit -m "pesan"
git push
```
`config.json`, `data/state.json`, `data/log.json`, dan logo tidak ikut ke GitHub.
