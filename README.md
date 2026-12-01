# SITARA · demo full-stack

SITARA mempunyai dua portal pada satu backend dan satu SQLite di laptop. Portal petugas berada di `/staff`. Kiosk nasabah berada di `/kiosk`. Keduanya menggunakan **Simulation Mode**. Kategori, harga, saldo, transaksi, dan bukti adalah demonstrasi, bukan uang sungguhan. ESP32, load cell, webcam AI, dan model Teachable Machine belum dihubungkan.

## Mulai di Windows PowerShell

Untuk menjalankan frontend dan API dari satu server di laptop, setelah build jalankan `powershell -ExecutionPolicy Bypass -File ./start-sitara.ps1`. Buka `http://localhost:8000/kiosk` di laptop dan `http://IP-LAPTOP:8000/kiosk` di tablet pada Wi-Fi yang sama. Portal petugas ada di `/staff`. Skrip lokal mengatur akun petugas `otom` dengan password `111111` sesuai konfigurasi proyek saat ini. Ganti password sebelum membuka akses publik karena kombinasi ini mudah ditebak.

Untuk scan QR dari kamera tablet, halaman perlu HTTPS. Cloudflare Quick Tunnel dapat meneruskan server laptop sementara dengan `cloudflared tunnel --url http://localhost:8000`. Buka alamat `https://...trycloudflare.com/kiosk` yang muncul. Alamat berubah tiap tunnel dimulai dan laptop harus tetap menyala. Quick Tunnel ditujukan untuk demo sementara, tidak mendukung SSE; aplikasi tetap melakukan pembaruan berkala. Pastikan hanya data dan kredensial demo dipakai pada URL yang dibagikan. [Panduan Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

Jalankan di root workspace. Gunakan jaringan privat dan identitas fiktif untuk demo HTTP LAN.

```powershell
python -m pip install -r backend/requirements.txt
npm.cmd ci
$env:SITARA_STAFF_USER = "petugas_demo"
$env:SITARA_STAFF_PASSWORD = "ganti-password-demo-yang-kuat"
python backend/seed_demo.py
npm.cmd run build
python -m uvicorn main:app --app-dir backend --host 0.0.0.0 --port 8000
```

Masuk di laptop melalui `http://localhost:8000/staff`. Buka `http://IP-LAPTOP:8000/kiosk` pada tablet dalam jaringan privat yang sama. Lihat alamat IP laptop dengan `ipconfig`. Izinkan port 8000 di Windows Firewall hanya untuk jaringan privat bila diperlukan. Hentikan server dengan **Ctrl+C**. File database default adalah `backend/sitara.sqlite3`, dan proses startup mempertahankan data yang telah ada. `SITARA_DB` dapat diisi dengan path SQLite lain sebelum menjalankan seed dan server.

Saat development frontend, jalankan `npm.cmd run dev -- --host 0.0.0.0` di terminal kedua. Vite meneruskan `/api` ke backend di `127.0.0.1:8000`. Tablet membuka `http://IP-LAPTOP:5173/kiosk`; seluruh request API tetap menuju backend laptop melalui proxy Vite. Kamera browser tablet umumnya tidak bisa dipakai di HTTP LAN, sehingga gunakan ID nasabah + PIN di jaringan lokal atau akses tunnel HTTPS untuk scan QR kamera. Pemindai menggunakan BarcodeDetector bila tersedia dan jsQR sebagai cadangan.

## Demo lengkap

1. Masuk ke portal petugas menggunakan kredensial dari variabel lingkungan. Seed menambahkan fixture **Botol plastik (demo) Rp2.000/kg**, **Kertas (demo) Rp1.000/kg**, dan **Kaleng (demo) Rp3.000/kg**. Harga dapat diubah dari **Kategori & harga**.
2. Buka kiosk. Daftarkan nasabah dengan nama, PIN enam digit, dan persetujuan data. Akun langsung aktif. ID dan QR digital tersedia di **Kartu digital**. Petugas dapat melihat kartu, mencetak dengan dialog browser, lalu menandai sudah dicetak. Pencetakan tidak membatasi setoran.
3. Nasabah memilih **Mulai setor**. Pada **Simulasi & alat**, petugas pilih kategori, confidence `0.90`, gram positif, berat stabil, koneksi siap, dan matikan **Platform kosong**. Nasabah menekan **Identifikasi & timbang**, lalu **Tambahkan item**.
4. Untuk item kedua, petugas aktifkan **Platform kosong**. Nasabah menekan **Platform sudah kosong**. Petugas pilih skenario berikutnya dan matikan **Platform kosong**, lalu nasabah menimbang lagi.
5. Nasabah memeriksa ringkasan dan menyetujuinya. Backend menghitung total, menyimpan transaksi dan satu kredit ledger secara atomik. Kiosk menampilkan bukti setelah commit. Ringkasan dan riwayat petugas ikut terbarui melalui event SSE dengan polling sebagai pemulihan koneksi.
6. Untuk jalur pengecualian, coba confidence `0.89` atau kategori `UNKNOWN`. Item masuk **Perlu perhatian**. Petugas memverifikasi kategori atau mengoreksi dengan alasan. Nasabah memeriksa ringkasan versi terbaru sebelum menyetujui. Berat tidak stabil, nol, negatif, atau lebih dari 20 kg ditolak dan perlu diukur ulang.
7. Untuk uji kegagalan, aktifkan **Gagalkan konfirmasi berikutnya sebelum commit**. Konfirmasi pertama memberi error 503 dan tanpa kredit. Tombol konfirmasi dapat ditekan ulang dengan kunci idempotensi yang sama.

## Struktur dan aturan data

- `backend/db.py` mengelola SQLite, WAL, foreign key, dan migrasi versi 1–3. `backend/seed_demo.py` menambahkan fixture kategori tanpa menimpa kategori yang sudah ada.
- `backend/core.py` memuat hash PIN/password berbasis scrypt, sesi bearer kedaluwarsa, idempotensi, nilai simulasi, audit, dan fungsi transaksi.
- `backend/main.py` memuat API, simulator, alur setoran, review petugas, ekspor CSV, SSE, dan penyajian build frontend dengan fallback rute SPA.
- `src/StaffPortal.tsx` dan `src/KioskPortal.tsx` menggunakan `src/api.ts` untuk backend yang sama. UI memakai tema forest green, komponen kartu, label status teks, fokus keyboard, dan tombol besar pada kiosk.

Rumus nilai demo per item adalah `gram × harga per kg / 1000`, dibulatkan **half-up** ke rupiah, lalu dijumlahkan. Harga disalin saat item valid dan terkunci. Harga yang diubah kemudian tidak mengubah item itu. Konfirmasi memakai revisi sesi dan `Idempotency-Key`. Transaksi, ledger, status sesi, dan rekaman kunci idempotensi masuk satu transaksi SQLite. Retry setelah respons hilang mengembalikan bukti yang sama. Kode QR hanya berisi identifier acak, sedangkan login tetap membutuhkan PIN. Sesi kiosk berakhir saat logout atau setelah 10 menit tanpa aktivitas.

## Verifikasi

```powershell
python -m pip install -r backend/requirements-dev.txt
$env:PYTHONPATH = "backend"
python -m pytest backend/test_workflow.py -q
npm.cmd run typecheck
npm.cmd run build
```

Tes backend mencakup registrasi dan retry, ID/QR + PIN, akses role/ownership, cetak dan rotasi QR, confidence 0.90/0.89, berat tidak stabil, multi-item, harga snapshot, review, pembatalan, kegagalan sebelum commit, dua konfirmasi serentak, satu ledger, dan persistensi. Tes browser lokal juga dilakukan pada dua tab untuk registrasi, kartu, setoran dua item, bukti, dan sinkronisasi riwayat.

## Batas integrasi hardware

Mode hardware belum tersedia. ESP32 dan HX711 belum dikalibrasi. Faktor kalibrasi, format serial, kelas model AI, serta ambang stabilitas hardware perlu diverifikasi sebelum adapter fisik dibuat. Inferensi Google Teachable Machine akan berjalan di Python pada laptop. Backend simulasi menghasilkan capture dari sisi server sehingga kiosk tidak memasok confidence, gram, atau harga untuk transaksi. Tidak ada firmware yang diubah.

## Firebase Hosting

Frontend dikonfigurasi untuk project Firebase `sitara-id`. Firebase Hosting menyajikan isi `dist` dan mengarahkan route SPA seperti `/staff` serta `/kiosk` ke `index.html`.

```powershell
npm.cmd run build
$env:XDG_CONFIG_HOME = Join-Path (Get-Location) ".firebase-cli-config"
npm.cmd run hosting:deploy
```

Konfigurasi login Firebase CLI untuk workspace ini disimpan lokal di `.firebase-cli-config` dan tidak ikut di-commit.

Firebase Hosting hanya mempublikasikan frontend. Agar login dan transaksi bekerja dari alamat `https://sitara-id.web.app`, FastAPI harus tersedia pada URL HTTPS publik. Isi `VITE_API_BASE_URL` saat build dan tambahkan origin Firebase ke `SITARA_ALLOWED_ORIGINS` pada backend.

```powershell
$env:VITE_API_BASE_URL = "https://API-SITARA.example.com"
npm.cmd run build
$env:SITARA_ALLOWED_ORIGINS = "https://sitara-id.web.app,https://sitara-id.firebaseapp.com"
```

File `.env.firebase.example` mendokumentasikan variabel build. Jangan memasukkan kredensial backend atau Firebase CLI ke Git.
