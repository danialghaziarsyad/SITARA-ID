# SITARA — Master Context & Roadmap

**Audit baseline:** 2 Desember 2026  
**Dokumen:** sumber konteks untuk AI developer yang melanjutkan project  
**Aturan penting:** status di bawah didasarkan pada source/config dan pemeriksaan yang benar-benar dilakukan. Adanya file bukan bukti fitur bekerja.

## Cara membaca status

- **[SELESAI — diverifikasi]**: perilaku atau artefak telah diperiksa dengan hasil aktual yang tercatat.
- **[ADA — belum diverifikasi]**: implementasi/config ada, tetapi belum ada bukti runtime atau acceptance test memadai.
- **[SEBAGIAN]**: bagian tertentu tersedia; alur/fitur penuh belum terbukti.
- **[TODO]**: belum ditemukan implementasi yang memenuhi kebutuhan.
- **[KONFIRMASI]**: sumber berbeda atau bukti belum cukup untuk menetapkan keputusan/status.

Jangan menaikkan status hanya karena build berhasil, route ada, perangkat tercantum di UI, atau model berada di folder.

## 1. Project overview

SITARA adalah prototipe **Sistem Timbang dan Tabungan Sampah Terintegrasi** untuk operasional bank sampah. Nasabah menggunakan kiosk tablet untuk mendaftar atau masuk, mengidentifikasi dan menyetor sampah, mengonfirmasi ringkasan, lalu melihat saldo dan bukti transaksi simulasi. Petugas mengelola nasabah/kartu, kategori dan harga, antrean review, transaksi, laporan, serta pemantauan perangkat.

Target pengguna: nasabah bank sampah pada kiosk landscape dan petugas/operator pada laptop. Tahap saat ini masih pengembangan/pengujian. Uang, harga demo, saldo, dan transaksi bukan dana sungguhan. Webcam/AI dan timbangan mempunyai sumber readiness sendiri; status simulasi tidak boleh dilabeli sebagai perangkat nyata.

Repo memuat React/Vite/TypeScript, FastAPI, model Teachable Machine dan enam aset kategori. PostgreSQL diwajibkan backend aktif; SQLite tersisa sebagai arsip/migrasi. Antarmuka backend tersedia di `/kiosk` dan `/staff` saat FastAPI menyajikan build frontend.

## 2. Final architecture yang disepakati

```text
Customer tablet/browser ─┐
                         ├─ Firebase Hosting (frontend build) ─ HTTPS API ─ FastAPI on Render
Staff laptop/browser ────┘                                           │
                                                                       └─ Supabase PostgreSQL
                                                                          SITARA-ID
                                                                          public / sitara_test

Kamera lokal pada browser/laptop → Teachable Machine di browser/laptop
ESP32 + HX711 + load cell → USB Serial → local Python bridge pada laptop gateway (rencana)
```

| Komponen | Keputusan dan kondisi |
|---|---|
| Frontend | React + Vite + TypeScript + Tailwind. **[SELESAI — build]** `npm.cmd run build` berhasil pada audit sebelumnya; UI aktual ada di `src/`. Build bukan bukti seluruh alur UI/API berfungsi. |
| Frontend publik | Firebase Hosting, isi `dist`. **[DEPLOYED — 3 Desember 2026]** project `sitara-id`, URL `https://sitara-id.web.app`; `/kiosk` dan bundle HTTP 200. Bundle yang terlayani memuat API origin `https://sitara-id.onrender.com` dan tidak memuat `http://localhost:8000`. |
| Backend | FastAPI/Python. **[SELESAI — smoke test lokal]** `/api/health` mengembalikan `ok`, `database=postgresql`; `/kiosk` dan `/staff` HTTP 200; CORS preflight Firebase lolos. |
| Backend publik | Render, satu service bernama `SITARA-ID`. **[BELUM SIAP — perlu deploy/cek runtime]** `https://sitara-id.onrender.com/api/health` sebelumnya merespons 404 pada 2 Desember 2026. Source mendefinisikan endpoint health, Dockerfile menjalankan FastAPI, dan `render.yaml` memeriksa `/api/health`; revisi aktif, environment `DATABASE_URL`, dan hasil deploy terbaru belum dapat diverifikasi dari workspace. |
| Database | Satu project Supabase **`SITARA-ID`**; jangan membuat project kedua. `public` untuk aplikasi dan `sitara_test` untuk pengujian terisolasi pada database yang sama. **[SELESAI — koneksi lokal]** health lokal membuktikan koneksi PostgreSQL. |
| AI | Google Teachable Machine berjalan di browser laptop (bukan ESP32), model ada di `public/model/`. **[SEBAGIAN — alur kiosk tersambung]** nasabah sekarang melihat uji kamera/model pada kiosk; label/confidence aktual dikirim ke capture API. Berat tetap berasal dari simulator. |
| Hardware | ESP32 Dev Module + HX711/load cell via USB Serial. Python bridge lokal pada laptop menjadi adapter yang direncanakan. **[TODO]** firmware/serial bridge dan kalibrasi produksi belum ditemukan/diverifikasi. |

SITARA master ini lebih baru daripada konteks awal yang menyebut SQLite sebagai pilihan awal. Konfigurasi kode/percakapan terakhir memilih PostgreSQL-only, SQLite tanpa fallback. Jangan menghidupkan fallback SQLite.

## 3. Business flow yang disepakati

1. **Registrasi otomatis:** nasabah memilih baru, memasukkan nama, kontak opsional, PIN enam digit, dan persetujuan. Backend membuat ID unik, hash PIN, akun aktif, QR identifier unik, dan sesi agar nasabah dapat langsung mulai setor. Registrasi tidak menunggu approval petugas.
2. **Kartu:** petugas membuka dan mencetak kartu nasabah; petugas menandai status cetak. QR mengidentifikasi akun, bukan kredensial login. Login tetap memerlukan PIN. Cetak ulang mempertahankan QR; rotasi QR adalah aksi berbeda yang membatalkan QR lama.
3. **Login:** ID + PIN atau pindai QR lalu PIN. Kiosk menghapus data pribadi setelah logout/timeout. QR scan membutuhkan secure context (HTTPS/localhost); sediakan ID + PIN sebagai fallback.
4. **Sesi setoran:** satu sesi hanya memakai satu source mode. Sebelum sesi, platform harus kosong dan baseline/tare valid. Untuk sistem saat ini source yang benar adalah simulator.
5. **Identifikasi → timbang:** classifier mengembalikan label dan confidence asli; timbangan mengembalikan RAW/FILTERED/net weight/stabilitas. Satu siklus mewakili satu item/kategori. AI satu label tidak membuktikan sampah tidak tercampur.
6. **Validasi item:** kategori aktif; confidence **≥ 0.90**; berat positif, stabil, terkalibrasi, dalam batas sistem (kode README menyebut maksimum 20 kg); capture segar dan konsisten. Nilai 0.90 lolos. Confidence rendah/unknown dapat diulang atau masuk review. Berat invalid wajib ditimbang ulang; petugas tidak boleh bypass.
7. **Harga dan jumlah:** backend authoritative; snapshot harga disimpan ketika item dikunci. Rumus dokumen sekarang `gram × harga/kg ÷ 1000`, dengan half-up per item pada implementasi demo. Ini harga/nilai simulasi, bukan tarif resmi.
8. **Multi-item:** platform harus kembali kosong sebelum siklus berikutnya; item/capture tidak boleh diduplikasi. Ringkasan memperlihatkan detail item dan total.
9. **Review pengecualian:** petugas bisa verifikasi atau koreksi kategori dengan alasan audit, tanpa memalsukan confidence/berat. Nasabah harus mengonfirmasi ulang apabila revisi mengubah daftar/nilai.
10. **Konfirmasi dan ledger:** konfirmasi memakai revision dan idempotency key. Backend secara atomik menyimpan transaksi unik, satu wallet ledger credit, status selesai, dan receipt. Retry/double-click hanya menghasilkan satu kredit. Jangan tampilkan sukses sebelum commit.
11. Semua saldo, pembayaran, receipt dan angka transaksi tetap **simulasi**; tidak ada cash-out, QRIS, atau pembayaran nyata.

### Implementasi business logic yang terlihat

- **[ADA]** Route backend untuk registrasi, login, kategori, customer/card, deposit/capture/item/review/confirm/cancel/receipt, laporan, overview, devices, event SSE dan simulasi ditemukan di `backend/main.py`.
- **[ADA]** Adapter DB PostgreSQL dan schema berada di `backend/db.py`; concurrency/idempotency protections dan ledger harus dipastikan kembali dengan workflow suite terbaru.
- **[ADA — manual]** Startup lokal menetapkan staff `otom`; README/start script menyebut password demo `111111`. Jangan gunakan kredensial ini pada deployment publik.
- **[SELESAI — audit baca-saja 2 Desember 2026]** `public` berisi 19 tabel dan 125 row saat audit; 19 PK constraints, 12 FK constraints, 8 unique constraints, 2 check constraints, 28 indexes, 8 sequences; 0 unvalidated constraints dan 0 invalid/not-ready indexes; database size 13 MB. Tabel transaksi dan wallet ledger masing-masing 0 row pada saat query. Jumlah row dapat berubah dengan penggunaan aplikasi.
- **[SELESAI — workflow/regression 2 Desember 2026]** `backend/test_db_cursor.py` + `backend/test_workflow.py`: 13 passed, 0 failed, 0 skipped dalam full rerun, 1 warning deprecation Starlette/httpx. Isolasi fixture melakukan assert `current_schema()` sebelum destructive setup; run tersebut menggunakan `sitara_test`. Satu full run sebelumnya mengalami koneksi pooler ditutup setelah beberapa tes; failing scenario lulus saat dijalankan sendiri dan full rerun berikutnya lulus. Catat flakiness koneksi sebagai risiko, bukan bug business logic yang terbukti.
- Backend membuka psycopg connection per unit-of-work dan memakai Supabase shared pooler; tidak ada in-process pool. Untuk beban demo sekarang ini sederhana dan memadai, tetapi ukur latency/connection churn bila concurrency meningkat. Jangan menambah pool/infra tanpa data beban.
- SQL aplikasi memakai parameter binding untuk nilai; interpolasi SQL yang terlihat berada pada migrator menggunakan nama tabel/kolom dari struktur sumber dan quoting identifier. Auth memakai scrypt; session disimpan sebagai token hash. Audit security lengkap/RLS/least privilege/credential rotation publik masih perlu sebelum data sungguhan.

## 4. UI/UX requirements

Gunakan UI UX Pro Max sebagai panduan saat mengubah interface. Skill sudah tersedia di `.agents/skills/ui-ux-pro-max/SKILL.md`. Arah yang disepakati: profesional, modern, light forest green, putih, mint; bukan dashboard gelap. Pertahankan Bahasa Indonesia, logo/aset SITARA, six-category mapping, dan tata letak responsif tablet landscape serta laptop.

Prinsip wajib: fokus keyboard jelas; label form permanen; status punya teks selain warna; error dekat kontrol; ukuran target sentuh sekitar 44 px; loading/empty/offline state eksplisit; tidak ada horizontal overflow; gambar punya alt/ukuran reservasi; hormati reduced-motion; jangan menampilkan data demo sebagai live hardware.

### Petugas `/staff`

- Login petugas; sidebar dapat collapse/expand dengan affordance `>`/`<`; menu tetap berfungsi saat collapsed.
- Overview operasional dan perhatian/review; jangan tampilkan angka sensor fiktif sebagai real.
- Monitoring AI/kamera dan pengujian AI tanpa membuat transaksi.
- Customer list/search/detail, ID/QR, status akun/kartu, print/mark printed, riwayat.
- Queue kasus confidence rendah/unknown dan resolution dengan audit; berat tidak valid harus ditimbang ulang.
- Kategori dan harga simulasi, transactions/history/filter/detail, reports/CSV.
- Monitoring perangkat, backend, kamera, serial, HX711, RAW/FILTERED, tare, calibration workflow dan diagnostics. Status tanpa koneksi harus jelas.
- Simulation controls hanya untuk petugas/test; bedakan dari capture produksi.

### Customer kiosk `/kiosk`

- Landing pilihan “Sudah terdaftar” / “Belum terdaftar”; tidak ada tautan pindah ke portal staff selain path `/staff`.
- Registrasi/login; opsi ID + PIN dan scan QR + PIN; digital QR tidak boleh menampilkan label “QR belum aktif”.
- Sesi baru langsung dapat setor; instruksi kamera, live preview, status sumber klasifikasi dan confidence.
- Siklus satu barang: identifikasi → validasi → berat → hasil → tambah item/angkat barang → ringkasan → konfirmasi → receipt/saldo simulasi.
- Tampilkan 6 kategori/aset saja: Kardus, Plastik PET, Plastik HDPE, Kaleng (Aluminium), Botol Kaca, Plastik Fleksibel. Jangan menambah jenis tanpa keputusan produk.
- Loading, permission kamera, reconnect, timeout, retry/cancel, review wait, empty/error state dan logout yang membersihkan data.

### Kondisi UI teramati

- **[ADA]** `src/StaffPortal.tsx`, `src/KioskPortal.tsx`, `src/Operations.tsx`, `src/Dashboard.tsx`, `src/CameraPanel.tsx`, `src/AiCameraTest.tsx`, `src/WeightChart.tsx`, `src/ui.tsx` dan aset kategori.
- **[SELESAI — integrasi awal]** uji model ditempatkan di kiosk nasabah; capture API menerima label/confidence aktual dari classifier browser, sementara gram/stabilitas tetap dari simulator. Regression test untuk kontrak campuran ini lulus. Hasil klasifikasi belum dievaluasi accuracy-nya dan score dari browser tetap tidak dapat dianggap server-attested.
- **[ADA — risiko integrasi]** `Operations.tsx` meminta telemetry `/api/snapshot` dan kalibrasi `/api/calibration`; route backend yang terdaftar di `main.py` tidak memuat endpoint tersebut. Diagnostik/kalibrasi UI tidak boleh dianggap berjalan sampai kontrak backend tersedia dan dites.
- **[ADA — perlu perbaikan]** `src/AiCameraTest.tsx` terlihat berisi string literal `` `r`n `` di JSX antara teks confidence dan daftar kelas; periksa apakah artefak itu berdampak pada runtime/render.

## 5. AI / Teachable Machine

- File model tersedia pada `TEACHABLE MACHINE/` dan `public/model/`: `model.json`, `metadata.json`, `weights.bin`. Model metadata: TM.js 1.7.4, library 0.8.4-alpha2, input image size 224, label terurut `Kardus`, `Plastik HDPE`, `Kaleng`, `Botol Kaca`, `Plastik Fleksibel`, `Plastik PET`.
- Kategori resmi harus dipetakan eksplisit dan dinormalisasi tanpa mengubah label mentah yang dilaporkan classifier. Aset disediakan di `public/category-*.png` dan `tipe sampah/`.
- `src/AiCameraTest.tsx` memakai `@teachablemachine/image`, memuat model melalui URL lokal `/model/`, memakai webcam melalui `getUserMedia`, menyediakan selector kamera eksternal, menampilkan ROI kuning statis, raw prediction, rata-rata temporal sampai 7 frame dan konsistensi top-label 5 dari 7 frame. Ambang tampil 90%.
- **[ADA — belum diuji end-to-end]** kode uji model ada, tetapi file saja tidak membuktikan model berhasil di-load offline, kamera bekerja di semua browser, inference sesuai preprocessing, atau akurasi memadai. Belum ada confusion matrix/held-out evaluation yang terverifikasi.
- ROI kuning saat ini elemen visual overlay; bukan object detector atau tracking. Jangan menyebutnya tracking objek nyata.
- Confidence adalah keyakinan keluaran model, bukan probabilitas terkalibrasi atau akurasi. Jangan menaikkan, mengganti, atau membuat confidence palsu. Ambang tetap ≥90%.
- Berikutnya: verify exact TM preprocessing (224, resizing/crop, RGB, normalization sesuai library), checksum/load model offline, permissions, integrated device selection, test six classes with held-out set/environmental variation, confusion matrix/per-class recall/precision, false-positive review, mismatch handling, freshness/frame consistency. Pertahankan inferensi di laptop/browser, bukan ESP32.
- **[SEBAGIAN]** route capture memakai classifier browser jika payload ada; legacy simulator masih digunakan untuk berat. Capture ID mengikat hasil pada sesi. Belum ada scale hardware atau attestasi server untuk payload browser; mode ini hanya prototipe/uji.

## 6. Hardware integration

Komponen rencana: laptop/operator sebagai gateway, webcam laptop atau kamera UVC, ESP32 Dev Module, HX711, load cell baru yang belum terkalibrasi, USB Serial. AI inference tetap pada laptop. ESP32 tidak menjalankan model.

- **[TODO]** Tidak ditemukan firmware source (`.ino`, `.cpp`, `.h`) pada file list audit. Jangan menyimpulkan tidak ada firmware di luar workspace.
- **[TODO]** Tidak ditemukan Python serial bridge atau pySerial dependency pada `backend/requirements.txt`.
- **[ADA — placeholder]** Devices route melaporkan `hardware=NOT_CONNECTED`, `hardware_calibrated=false`, `ai_hardware=NOT_CONNECTED`, `camera_hardware=NOT_CONNECTED`; ini adalah status yang benar untuk belum terkoneksi, bukan pembacaan live.
- UI mengharapkan RAW/FILTERED, tare, beban acuan dan verification; endpoint telemetry/calibration perlu dibangun/diuji, karena rute terkait tidak ditemukan di backend.
- Serial protocol, newline/JSON framing, handshake/version, reconnect, timeout, timestamp, CRC/error policy, COM selection dan akses serial tunggal belum ditetapkan.
- Wiring HX711 GPIO32/33 pada paket konteks hanyalah usulan, bukan hasil inspeksi wiring aktual. Tegangan, ground, kabel load-cell, pemasangan mekanis dan pinout harus diverifikasi sebelum dinyalakan.
- Calibration factor tidak tersedia; tare hanya menetapkan nol, tidak mengkalibrasi skala. Gunakan beban referensi terverifikasi dan logging drift/no-load/load/repeatability. Jangan membuat angka kalibrasi.
- Definisikan noise/stability window, net-weight, settling, empty-platform detection dan max weight berbasis uji. Fail closed bila belum calibrated/stable/fresh.
- Jangan mengubah firmware existing tanpa scope/otorisasi eksplisit; pertahankan mode simulasi.

## 7. Database & backend

### Target

- Satu Supabase project `SITARA-ID`; `DATABASE_URL` di environment, tidak di source, frontend, dokumentasi, log, screenshot, atau Git.
- `public` app; `sitara_test` untuk workflow tests. Karena keduanya satu database, semua fixture destructive wajib memastikan `current_schema() = sitara_test` sebelum migration/`TRUNCATE`; schema bukan project Supabase kedua.
- PostgreSQL menjadi satu-satunya runtime DB. SQLite lama adalah arsip backup/migrasi, tidak fallback.
- Backup sebelum migration, integrity/checksum, transactional additive merge, preserve existing target, conflict report, row count/hash/FK/sequence verification, safe idempotent rerun.

### Schema/behavior yang terlihat

`backend/db.py` berisi schema `staff`, `customers`, `cards`, `auth_sessions`, `login_attempts`, `categories`, `deposits`, `captures`, `items`, `reviews`, `transactions`, `wallet_ledger`, `idempotency`, `audit_events`, `simulation`, `events`, `registration_limits`, `schema_migrations`; key dan foreign-key constraints ada. Implementasi PostgreSQL cursor adapter termasuk mapping row untuk query. Skema aktual di production tetap harus diverifikasi dengan backup/read-only inspection sebelum perubahan berikutnya.

`backend/core.py` dan `main.py` berisi auth token/session, scrypt password/PIN, idempotency, authorization, flow and pricing; audit concurrency/idempotency dan API behavior perlu workflow tests, jangan mengasumsikan semua acceptance lulus dari inspeksi source.

### Test isolation dan catatan

- `backend/test_workflow.py` memilih `SITARA_TEST_DATABASE_URL` atau fallback ke `DATABASE_URL`, mendeteksi project/DB yang sama, membuat schema `sitara_test`, menetapkan search_path dan mengecek current schema sebelum migration dan fixture. Uji konfigurasi agar koneksi pooler benar-benar memakai schema tersebut.
- **Jangan jalankan suite destructive jika assertion schema tidak lulus.** Tidak ada project testing Supabase kedua; pengguna menegaskan hanya satu project.
- **[KONFIRMASI]** Catatan sebelumnya memiliki hasil 13 passed dari penggunaan test DB, tetapi perubahan isolasi ke schema yang sama kemudian dicoba dan hasil penuh terbaru tidak tersedia/konklusif. Beberapa percobaan sebelumnya gagal saat setup; jangan mengutip 13 pass sebagai hasil konfigurasi `sitara_test` terkini.
- Cursor regression tests tersedia di `backend/test_db_cursor.py`. Lingkungan kerja saat audit tidak memungkinkan rerun final karena dependency path lokal terlindungi dan environment/DB secret tidak tersedia dalam proses audit ini.
- Backup lokal yang teramati: `.migration-backups/postgres-production/`, `.migration-backups/postgres-after-migration/`, `backend/sitara.before-migration-20261202T061810Z.sqlite3`, `backend/sitara.pre-postgres-backup-20261201-221831.sqlite3`, `backend/sitara.sqlite3`. Folder dump di-ignore. Jangan commit backup atau inspect/output personal fields.

### Security

Tidak ada credential yang dicatat di dokumen ini. Jangan pernah commit URI, password, token, Firebase CLI state, customer PIN/QR/session, atau production data. Bila database credential pernah dipaste ke chat/log, rotasi credential. Staff demo `otom/111111` hanya lokal/demo dan harus diubah/dirotasi sebelum dibuka publik. Auth hardening, secure cookies/CSRF dan rate limiting perlu audit terhadap implementasi nyata.

## 8. Hosting dan koneksi perangkat

### Firebase Hosting

- `firebase.json`: hosting `public=dist`, SPA rewrite `** → /index.html`, cache asset immutable dan index no-cache.
- `VITE_API_BASE_URL` digunakan frontend saat build; `.env.production` dan `.env.firebase.example` saat ini menunjuk `https://sitara-id.onrender.com`. Nilai URL publik di-embed ke bundle; jangan menaruh secret di Vite env.
- **[DEPLOYED — 3 Desember 2026]** Firebase Hosting deploy berhasil. `/kiosk` serta bundle JS HTTP 200; audit bundle memastikan API base Render dan tidak ada origin localhost untuk API.

### Render

- `render.yaml`: service `SITARA-ID`, runtime Docker, repository root and Docker context explicitly `.`, Dockerfile `./Dockerfile`, health check `/api/health`; `DATABASE_URL` dan `SITARA_STAFF_PASSWORD` `sync:false`; staff username `otom`; CORS origin list mencakup Render/Firebase URLs.
- `Dockerfile`: build Node 22 stage lalu Python 3.12 stage; app `uvicorn main:app`, port Render. Route `/api/health` ada pada backend source. **[ADA — konfigurasi]**; runtime deployment terbaru, environment secrets, dan cloud DB connection belum diverifikasi. Render API key tidak tersedia di environment kerja saat audit deployment.
- Backend CORS defaults now include both Firebase Hosting origins and Render origin; `SITARA_ALLOWED_ORIGINS` can still explicitly override the defaults. Verify the deployed service after updating its source/runtime.
- Verify Render env via secure dashboard/API; never put secrets in `render.yaml`. Deploy status/current commit/log/health needed.

### Supabase

- Satu project ID bernama `SITARA-ID`. URI rahasia harus diatur pada Render environment `DATABASE_URL`, bukan di GitHub atau Vite.
- Runtime app uses `public`; local dev can use same project `public` only with test/demo data as directed. Destructive tests must use `sitara_test`.
- Verify SSL, Supabase pooler compatibility, connection pooling, production row counts/constraints and role privileges. Never run test fixture against public.

### Browser camera/hardware bridge

Firebase/Render hosted site is HTTPS, so browser permission is possible. But webcam/USB Serial on user's tablet are local device capabilities; cloud FastAPI on Render cannot directly see them. Browser `getUserMedia` can access its own camera with explicit permission. ESP32 USB attached to operator laptop needs local Python bridge/service or supported browser Web Serial, secure context and browser support. Recommended path stays local Python bridge on operator laptop; its authenticated HTTPS/WSS local agent/API and origin/CORS design has not been implemented/decided. Do not imply public backend can open laptop COM ports.

## 9. Ordered MASTER TODO roadmap

### Phase 0 — Audit project and stabilize

- [x] Inventory source/docs/model/assets/config; inspect UI UX Pro Max instructions.
- [x] Confirm local health and pages worked in the prior run: health `ok/postgresql`, `/kiosk` 200, `/staff` 200.
- [ ] Run current clean typecheck, frontend build, cursor tests, workflow suite with schema guard and capture results.
- [ ] Verify migration/backup manifests and current `public` vs SQLite state read-only; no destructive test in public.
- [ ] Reconcile README versus code: README says Python Teachable Machine inference; code currently loads `@teachablemachine/image` in browser and kiosk capture is simulated.
- [ ] Fix or verify literal `` `r`n `` in `AiCameraTest.tsx`.
- [ ] Record current git diff and ensure no secret, local db, backup, generated dependencies/model weights unintentionally tracked.

### Phase 1 — UI/UX completion

- [ ] Walk every staff route/menu and kiosk state in browser; check all controls, sidebar collapse, route refresh, form/errors, keyboard, contrast, 44px targets, tablet landscape and laptop responsive behavior.
- [ ] Resolve telemetry/calibration UI/API mismatches; label simulation/unavailable states accurately.
- [ ] Verify six category images/labels in category catalog, AI result and transaction summary; remove unsupported categories only if data migration preserves historical values.
- [ ] Add accessible camera permission/selection/loading/offline/retry states; preserve approved light-forest theme and brand assets.
- [ ] Store screenshots or QA checklist only if asked; don't alter product logic under a visual-only task.

### Phase 2 — Backend and business logic

- [ ] Audit endpoints/role ownership, PIN/password hashing, login attempt limits, token expiration/logout and log redaction.
- [ ] Confirm registration retry idempotency, customer/card/QR print vs rotate semantics.
- [ ] Exercise state machine, review, price snapshot, calculation rounding/bounds, cancellation, revision confirmation.
- [ ] Verify confirm lock/concurrency: one deposit → exactly one transaction + ledger credit; controlled 503 rolls back fully.
- [ ] Check SSE auth/scoping/reconnect and polling fallback across two sessions.
- [ ] Close missing `/api/snapshot`, `/api/calibration` contract or change UI to actual available API; don't leave broken controls.
- [ ] Add regression tests for every corrected contract; run against `sitara_test` only.

### Phase 3 — Teachable Machine

- [ ] Verify local model files/checksum/label mapping and inference path in offline browser.
- [ ] Confirm TM.js preprocessing/input and camera selection on intended laptop/browser; test camera stop and permission denial.
- [ ] Test ROI overlay behavior; clearly describe it as guide only unless true detection/tracking is implemented.
- [ ] Capture raw predictions, temporal average and 5/7 consistency; prove threshold remains 0.90 without modifying scores.
- [ ] Evaluate on a separate labeled hold-out set with per-class metrics/confusion matrix; vary angle, light, background, distance, empty/mixed/multiple objects.
- [ ] Define unknown/low confidence path and avoid guaranteed accuracy claims.
- [ ] Integrate actual AI result into kiosk capture with source/freshness/ID binding; prove no transaction can use stale/forged client data.

### Phase 4 — ESP32 + HX711

- [ ] Locate/confirm firmware source and actual wiring/model before edits. Keep user instruction: do not modify firmware absent explicit authorization.
- [ ] Confirm mechanical mounting, wiring, load cell capacity, HX711 power, ground, GPIO, serial port on the physical setup.
- [ ] Agree versioned serial frame/protocol, sample rate, parse/errors/timeout/reconnect, tare and empty-platform signal.
- [ ] Implement local Python bridge/device health only after protocol defined; never expose public COM access.
- [ ] Characterize raw drift/noise and stable window; calibrate using known reference loads, multiple points/repeats, tare and linearity checks.
- [ ] Persist calibration metadata/version; fail closed before calibration or stale/disconnected/unstable readings.
- [ ] Expose RAW/FILTERED/net grams with clear units; verify web trigger → bridge → ESP32 response and acknowledgement.

### Phase 5 — Full-stack integration and Simulation Mode

- [ ] Demonstrate end-to-end registration → customer session → QR/card workflow → multi-item deposit → confirm → receipt → one ledger credit.
- [ ] Ensure simulation mode visibly marked and all capture values originate from operator simulator, not fabricated “live” readings.
- [ ] Test low confidence, unknown class, unstable/zero/negative/>limit weight, review, correction, cancellation and failure/retry.
- [ ] Test restart persistence and two-browser/two-device refresh/reconnect.
- [ ] Only call a feature finished when browser/API/database behavior is demonstrated and test results recorded.

### Phase 6 — Database and migration

- [x] PostgreSQL-only runtime code path; SQLite not selected as runtime fallback.
- [x] Prior migration process reported additive merge, backup before/after, and idempotent dry-run; treat as historical evidence, reverify current state read-only.
- [ ] Verify backups are readable/checksum-valid, protected/ignored and restore-tested without overwriting live DB.
- [ ] Inspect schema migrations, FKs, unique constraints, sequences, orphan rows and record counts for `public`.
- [ ] Verify `sitara_test` schema isolation with actual current driver/pooler; assert current schema before fixture truncates.
- [ ] Keep one Supabase project. Test schema name is not a separate project.
- [ ] Prepare recovery/restore and production migration procedure; production DB mutation only after explicit approval and verified backup.

### Phase 7 — Firebase + Render + Supabase deployment

- [x] Set build-time `VITE_API_BASE_URL=https://sitara-id.onrender.com` in production env; current local build passed and emitted no localhost API origin.
- [x] Verify Firebase project binding, Hosting deploy, deployed bundle URL and client API routes with local port 8000 stopped: Hosting `/kiosk` and JS bundle returned HTTP 200; JS uses Render origin and no localhost API origin.
- [ ] In Render Dashboard, update the existing `SITARA-ID` service Docker settings to repository root (Root Directory blank or `.`), Dockerfile path `./Dockerfile`, and Docker context `.`; deploy latest `main`. Dockerfile is verified tracked at root in GitHub `main` (`bc64abd`), not ignored. Render reported it missing, so dashboard path/context does not match the repo root or Blueprint. Render docs place runtime/source changes under service Settings → Build → Source → Edit; root-relative settings are documented at [Render monorepo support](https://render.com/docs/monorepo-support).
- [ ] User reports Render environment variables are already configured; verify the keys `DATABASE_URL`, `SITARA_STAFF_PASSWORD`, and `SITARA_ALLOWED_ORIGINS` exist without exposing values. After deploy, verify health check `/api/health`, current commit, and Supabase connection; do not request/re-enter credentials unless an absent key is proven.
- [ ] Deploy backend, then build/deploy frontend with correct API URL; smoke test from actual Firebase URL: health, login, register test account, categories, create/cancel test deposit, no production financial data.
- [ ] Confirm local AI browser permission on hosted site and document that AI runs on client/laptop.
- [ ] Decide and implement local Python bridge connectivity/auth/TLS/CORS; hosting alone cannot bridge tablet to laptop serial.
- [ ] Verify public routes, rollback deployment and secrets rotation plan. Do not commit URI or API key.

### Phase 8 — Final testing, QA and demo readiness

- [ ] All `test_db_cursor.py` and `test_workflow.py` pass in `sitara_test`; zero skip/error; report exact invocation/count.
- [ ] TypeScript typecheck and production build pass; warnings (e.g. large JS bundle) reviewed.
- [ ] Browser E2E for kiosk and staff, including two browsers/tablet landscape, permission states, offline/retry, CORS and refresh/deep-link.
- [ ] AI evaluation report and hardware calibration report attached to release evidence; do not conflate model confidence with accuracy.
- [ ] Render/Firebase/Supabase smoke test success on deployed commit with secrets not disclosed.
- [ ] Demo walkthrough: new customer/QR; staff print; customer logs in; 90% valid; multi-item; updated confirmation; exactly one simulated balance credit; receipt/history sync; 89% review; invalid weight rejected; server failure retry safe.
- [ ] Rehearse startup/stop, backups/restore, account cleanup and known limitations. Mark final only after all applicable criteria pass.

## 10. Acceptance criteria

An AI developer should mark a row done only with reproducible evidence:

| Area | Acceptance evidence |
|---|---|
| Signup/login/QR/card | API + browser tests: active account, unique ID/QR, PIN required, print status independent, repeat request safe, logout clears private view. |
| AI | Model loads offline; browser camera authorized; six labels map correctly; raw/filter outputs shown; threshold exact; hold-out metrics recorded; no fake confidence/tracking. |
| Weight | RAW/FILTERED sourced from actual ESP32 serial when hardware mode; calibration known/reference verified; stable net grams correct; disconnected/uncalibrated blocks deposit. |
| Simulated deposit | Real DB-backed state machine, multi-item/empty platform, price snapshot, review, revision and simulation labels. |
| Money invariants | One confirm creates one transaction/one ledger credit; concurrent retry/double click safe; pre-commit failure has no partial credit; receipt only after commit. |
| DB | PostgreSQL target/schema documented; backup restore/checksum; FK/sequence/hash/count checks; tests isolated in `sitara_test`, never truncate `public`. |
| UI | All routes/menu/buttons reachable, accessible feedback, tablet/laptop responsive, no dead actions; screenshots/manual checklist or browser automation evidence. |
| Hosting | Firebase public frontend calls current Render HTTPS API; CORS/login/health and safe test flow pass; Render is connected to same `SITARA-ID` project; no secret in repo. |
| Handover | Clean startup instructions, environment setup, demo credentials policy, deployment/rollback, test command/output, hardware/model limitations are accurate. |

## 11. Known issues, risks, contradictions

1. **AI trust/evaluation:** Teachable Machine inference runs in the laptop browser; kiosk capture now receives classifier label/confidence but score originates in client and is not cryptographically/server-attested. Weight remains simulated. Hold-out accuracy, camera permission flow, USB-webcam selection and real physical transaction are not verified.
2. **Telemetry API gap:** UI `Operations.tsx` requests `/api/snapshot` and `/api/calibration`, absent from enumerated `backend/main.py` routes. Monitoring/calibration UI is therefore not proof of real sensor/diagnostic functionality.
3. **No firmware/bridge located:** no `.ino`/C/C++ source or `pyserial` dependency found in audited files. Firmware might be outside workspace. Hardware electrical/protocol specs are not final.
4. **New load cell not calibrated:** hardware mode must stay unavailable; no conversion factor exists.
5. **Model performance unknown:** metadata proves six labels and 224 input, not accuracy. No verified hold-out score/confusion matrix; ROI is static visual guide, not tracker.
6. **Pooler reliability:** first full run on the current single-project `sitara_test` schema saw the Supabase pooler close connections during later workflow tests; the affected workflow passed alone and the full current-schema suite then passed 13/13. Keep an eye on connection stability and rerun suite if the provider restarts or pooler errors recur.
7. **Hosting mode:** Firebase production bundle now points to Render and contains no localhost API URL. Live Firebase `/kiosk` and JS bundle returned HTTP 200; local port 8000 was confirmed closed. Render Docker deploy failed to find `Dockerfile`, but the file is tracked at repo root in GitHub `main` (`bc64abd`). Root directory/Docker context/path must be aligned to repo root in Render before cloud-only API workflows are operational.
8. **Browser-hosted hardware:** public frontend cannot directly open a USB serial port attached to a different computer, and cloud Render cannot access operator laptop webcam/COM. A local authenticated bridge topology remains a design/integration blocker.
9. **Repository/model mismatch to examine:** source `TEACHABLE MACHINE/` and `public/model/` both exist; compare checksums/model version to avoid serving stale/different export.
10. **README/launch consistency:** verify `start-sitara.ps1` sets required `DATABASE_URL`, includes correct dependency path (PostgreSQL driver), seeds without destructive effects, and handles Python path containing spaces. Do not print database URI in logs.
11. **Security:** demo staff password is weak; QR is not auth; PIN low entropy; review cookie/token storage, TLS, CORS, rate limiting, CSRF/origin handling and log redaction before public data.
12. **Legacy context:** docs in `SITARA_Codex_Context` describe SQLite/local software-first as original baseline, while current project decisions moved to PostgreSQL/hosting. Apply current master architecture above; retain business rules. Where actual feature status contradicts design, mark TODO, not silently change product decision.

## 12. AI developer handover instructions

1. Read this file first, then inspect actual current `README.md`, relevant source and tests before coding. Context pack is product intent; source plus observed behavior determines implementation status.
2. Preserve one Supabase project `SITARA-ID`, schemas `public` and `sitara_test`; never create a second project or point destructive fixtures at `public`.
3. No credential/customer PII in files, Git, prompts/logs, terminal output or frontend bundle. Use private environment setup. Do not re-ask for already-provided product decisions; ask only for genuinely missing choices.
4. Do not change production DB, migrations, Firebase/Render deploy, or firmware without user request/approval appropriate to that external mutation. Back up and verify before DB changes.
5. Do not fabricate live hardware/model/customer data, confidence, tracking, calibration or test results. Keep simulator explicitly separated from live adapters.
6. Keep business rules server authoritative: PIN-authenticated QR login, 90% threshold, weight validity, price snapshot, revised confirmation, idempotency and atomic ledger.
7. Use `ui-ux-pro-max` for UI work. Keep light forest/mint palette, Indonesian labels, logo/category assets, responsive tablet/laptop navigation and accessible states. Avoid changing UI while backend-only task unless required.
8. Make small, focused changes. Don't delete legacy data, firmware or features to clear tests. Add regression coverage for bugs, then run relevant tests. Do not claim pass without actual results.
9. At handover, report files changed, tests (command and pass/fail/skip), build, migration/deployment status separately, source of any remaining blockers, and how to run/stop locally.

## Audit evidence snapshot

- Read `README.md`, the seven context/flow documentation files and four flowchart sources/preview index in `SITARA_Codex_Context/SITARA_Codex_Context/`.
- Read `.agents/skills/ui-ux-pro-max/SKILL.md` and inspected current React/Vite/FastAPI code/config/model metadata/assets.
- Frontend production build passed in recent session; bundle emitted a large-chunk warning (~1.38 MB JS minified).
- Local API health returned `ok` / `postgresql`; `/kiosk` and `/staff` returned HTTP 200 in recent session. This proves local app start + DB connectivity at that time, not complete workflow.
- Latest full workflow/regression suite passed 13/13 using `sitara_test`; new AI capture regression passed 1/1 using `sitara_test`. Public schema inventory was read-only; no migration ran.
- Firebase deploy completed to `https://sitara-id.web.app`; live `/kiosk` and JS bundle returned 200 and the JS contains Render API origin, not localhost. Local port 8000 was closed during verification. GitHub `main` at `bc64abd` contains root `Dockerfile`, `.dockerignore`, Render config and backend files. Render deployment failed with Dockerfile-not-found; current `/api/health` remains 404. Root directory/Docker context/path must be corrected in service settings. Docker engine is unavailable in the local workspace, so image build was not locally executed. Cloud API, Supabase runtime connection, authentication and data workflows remain unverified.
- No firmware source file was found by workspace file inventory; do not infer the hardware itself is absent.
- No secret values are included here.
