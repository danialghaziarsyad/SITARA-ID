# SITARA PostgreSQL full stack

SITARA mempunyai dua portal pada satu backend FastAPI dan database PostgreSQL. Portal petugas berada di `/staff`; kiosk nasabah di `/kiosk`. SQLite lama hanya arsip migrasi, bukan fallback. Keduanya menggunakan Simulation Mode; ESP32 dan load cell belum terhubung.

## Mulai di Windows PowerShell

Untuk menjalankan frontend dan API dari satu server di laptop, setelah build jalankan `powershell -ExecutionPolicy Bypass -File ./start-sitara.ps1`. Buka `http://localhost:8000/kiosk` di laptop dan `http://IP-LAPTOP:8000/kiosk` di tablet pada Wi-Fi yang sama. Portal petugas ada di `/staff`. Skrip lokal mengatur akun petugas `otom` dengan password `111111` sesuai konfigurasi proyek saat ini. Ganti password sebelum membuka akses publik karena kombinasi ini mudah ditebak.

Untuk scan QR dari kamera tablet, halaman perlu HTTPS. Cloudflare Quick Tunnel dapat meneruskan server laptop sementara dengan `cloudflared tunnel --url http://localhost:8000`. Buka alamat `https://...trycloudflare.com/kiosk` yang muncul. Alamat berubah tiap tunnel dimulai dan laptop harus tetap menyala. Quick Tunnel ditujukan untuk demo sementara, tidak mendukung SSE; aplikasi tetap melakukan pembaruan berkala. Pastikan hanya data dan kredensial demo dipakai pada URL yang dibagikan. [Panduan Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

Jalankan di root workspace. PostgreSQL wajib tersedia melalui `DATABASE_URL`; jangan arahkan test ke database production.

```powershell
python -m pip install -r backend/requirements.txt
npm.cmd ci
$env:DATABASE_URL = "<URI-POSTGRESQL-DEV>"
$env:SITARA_STAFF_USER = "petugas_demo"
$env:SITARA_STAFF_PASSWORD = "ganti-password-demo-yang-kuat"
python backend/seed_demo.py
npm.cmd run build
python -m uvicorn main:app --app-dir backend --host 0.0.0.0 --port 8000
```

Masuk di laptop melalui `http://localhost:8000/staff`. Buka `http://IP-LAPTOP:8000/kiosk` pada tablet di jaringan privat yang sama. File SQLite lama di `backend/` adalah arsip; backend tidak membacanya sebagai fallback.

Saat development frontend, jalankan `npm.cmd run dev -- --host 0.0.0.0` di terminal kedua. Vite meneruskan `/api` ke backend di `127.0.0.1:8000`. Tablet membuka `http://IP-LAPTOP:5173/kiosk`; seluruh request API tetap menuju backend laptop melalui proxy Vite. Kamera browser tablet umumnya tidak bisa dipakai di HTTP LAN, sehingga gunakan ID nasabah + PIN di jaringan lokal atau akses tunnel HTTPS untuk scan QR kamera. Pemindai menggunakan BarcodeDetector bila tersedia dan jsQR sebagai cadangan.

## Demo lengkap

1. Masuk ke portal petugas menggunakan kredensial dari variabel lingkungan. Seed menyiapkan enam kategori resmi SITARA dan harga awal. Harga dapat diubah dari **Kategori & harga**.
2. Buka kiosk. Daftarkan nasabah dengan nama, PIN enam digit, dan persetujuan data. Akun langsung aktif. ID dan QR digital tersedia di **Kartu digital**. Petugas dapat melihat kartu, mencetak dengan dialog browser, lalu menandai sudah dicetak. Pencetakan tidak membatasi setoran.
3. Nasabah memilih **Mulai setor**. Pada **Simulasi & alat**, petugas pilih kategori, confidence `0.90`, gram positif, berat stabil, koneksi siap, dan matikan **Platform kosong**. Nasabah menekan **Identifikasi & timbang**, lalu **Tambahkan item**.
4. Untuk item kedua, petugas aktifkan **Platform kosong**. Nasabah menekan **Platform sudah kosong**. Petugas pilih skenario berikutnya dan matikan **Platform kosong**, lalu nasabah menimbang lagi.
5. Nasabah memeriksa ringkasan dan menyetujuinya. Backend menghitung total, menyimpan transaksi dan satu kredit ledger secara atomik. Kiosk menampilkan bukti setelah commit. Ringkasan dan riwayat petugas ikut terbarui melalui event SSE dengan polling sebagai pemulihan koneksi.
6. Untuk jalur pengecualian, coba confidence `0.89` atau kategori `UNKNOWN`. Item masuk **Perlu perhatian**. Petugas memverifikasi kategori atau mengoreksi dengan alasan. Nasabah memeriksa ringkasan versi terbaru sebelum menyetujui. Berat tidak stabil, nol, negatif, atau lebih dari 20 kg ditolak dan perlu diukur ulang.
7. Untuk uji kegagalan, aktifkan **Gagalkan konfirmasi berikutnya sebelum commit**. Konfirmasi pertama memberi error 503 dan tanpa kredit. Tombol konfirmasi dapat ditekan ulang dengan kunci idempotensi yang sama.

## Struktur dan aturan data

- `backend/db.py` mengelola koneksi PostgreSQL, schema, transaksi, dan pemilihan database test. `backend/seed_demo.py` menyiapkan enam kategori SITARA.
- `backend/core.py` memuat hash PIN/password berbasis scrypt, sesi bearer kedaluwarsa, idempotensi, nilai simulasi, audit, dan fungsi transaksi.
- `backend/main.py` memuat API, simulator, alur setoran, review petugas, ekspor CSV, SSE, dan penyajian build frontend dengan fallback rute SPA.
- `src/StaffPortal.tsx` dan `src/KioskPortal.tsx` menggunakan `src/api.ts` untuk backend yang sama. UI memakai tema forest green, komponen kartu, label status teks, fokus keyboard, dan tombol besar pada kiosk.

Rumus nilai demo per item adalah `gram × harga per kg / 1000`, dibulatkan **half-up** ke rupiah, lalu dijumlahkan. Harga disalin saat item valid dan terkunci. Harga yang diubah kemudian tidak mengubah item itu. Konfirmasi memakai revisi sesi dan `Idempotency-Key`. Transaksi, ledger, status sesi, dan rekaman kunci idempotensi masuk satu transaksi PostgreSQL. Retry setelah respons hilang mengembalikan bukti yang sama. Kode QR hanya berisi identifier acak, sedangkan login tetap membutuhkan PIN. Sesi kiosk berakhir saat logout atau setelah 10 menit tanpa aktivitas.

## Verifikasi

```powershell
python -m pip install -r backend/requirements-dev.txt
$env:DATABASE_URL = "<URI-POSTGRESQL-PRODUCTION-UNTUK-PEMERIKSAAN-ISOLASI>"
# Workflow test memakai schema sitara_test di database SITARA-ID yang sama.
$env:PYTHONPATH = "backend"
python -m pytest backend/test_workflow.py -q
npm.cmd run typecheck
npm.cmd run build
```

Workflow tests memakai schema `sitara_test` yang terisolasi di database SITARA-ID yang sama. Fixture hanya mengosongkan tabel di schema tersebut; tabel aplikasi pada schema `public` tidak disentuh. Suite mencakup registrasi dan retry, ID/QR + PIN, akses role/ownership, cetak dan rotasi QR, confidence 0.90/0.89, berat tidak stabil, multi-item, harga snapshot, review, pembatalan, kegagalan sebelum commit, dua konfirmasi serentak, satu ledger, dan persistensi. Tes browser lokal juga dilakukan pada dua tab untuk registrasi, kartu, setoran dua item, bukti, dan sinkronisasi riwayat.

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

Firebase Hosting hanya mempublikasikan frontend. Untuk penggunaan yang dipilih saat ini, buka Firebase dari laptop yang sama dengan webcam dan jalankan FastAPI lokal di port 8000. Build Firebase memakai `VITE_API_BASE_URL=http://localhost:8000`; startup lokal harus mengizinkan origin Firebase lewat `SITARA_ALLOWED_ORIGINS`. Browser laptop memakai webcam langsung. Perangkat tablet/eksternal tidak dapat memakai localhost laptop; itu memerlukan API HTTPS/bridge yang belum dibuat.

```powershell
  $env:VITE_API_BASE_URL = "http://localhost:8000"
npm.cmd run build
$env:SITARA_ALLOWED_ORIGINS = "https://sitara-id.web.app,https://sitara-id.firebaseapp.com"
```

File `.env.firebase.example` mendokumentasikan variabel build. Jangan memasukkan kredensial backend atau Firebase CLI ke Git.
# SITARA PostgreSQL full stack

The backend requires PostgreSQL through `DATABASE_URL`; there is no SQLite runtime fallback. Workflow tests run in the isolated `sitara_test` schema inside the same SITARA-ID database. Test fixtures truncate only tables in that schema; public application tables are not touched.

## Back up and migrate existing SQLite data

Before importing, set `DATABASE_URL` in the current PowerShell process (never commit it). The migration preserves existing PostgreSQL rows and imports non-conflicting SQLite data. Then run:

```powershell
$secure = Read-Host 'Paste Supabase PostgreSQL URI' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  python backend/migrate_sqlite_to_postgres.py
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
}
```

The migration first verifies a logical PostgreSQL backup and a timestamped SQLite backup. It compares rows and unique keys, preserves existing PostgreSQL rows, imports non-conflicting SQLite records transactionally, archives the conflicting singleton simulation settings, verifies imported contents and counts, then aligns generated ID sequences. It refuses unresolved key conflicts.

Render uses `backend/requirements.txt` and `uvicorn main:app --host 0.0.0.0 --port $PORT`. Configure `DATABASE_URL`, `SITARA_STAFF_USER`, `SITARA_STAFF_PASSWORD`, and `SITARA_ALLOWED_ORIGINS` as Render environment variables. Do not place secrets in GitHub.
