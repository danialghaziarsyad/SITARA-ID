# 03 — Arsitektur backend dan kontrak implementasi

## A. Deployment lokal
Laptop menjalankan frontend, backend, SQLite, dan kelak Python AI + serial gateway. Tablet adalah browser client; tidak memiliki database sendiri. Semua komunikasi melalui backend, bukan antar-browser. Untuk produksi demo, prefer satu origin: FastAPI atau reverse proxy melayani build frontend + `/api`, termasuk fallback SPA untuk `/staff` dan `/kiosk`. Saat development, Vite boleh terpisah dengan proxy API/realtime agar tablet tidak mengarah ke `localhost` milik tablet sendiri.

Contoh akses development (port dan IP contoh, bukan konfigurasi terverifikasi):
- Laptop: `http://localhost:5173/staff`
- Tablet: `http://192.168.1.10:5173/kiosk`
- Vite bind LAN (`--host 0.0.0.0`), backend sesuai topologi; bila proxy lokal, backend cukup loopback. Jika API diakses langsung via LAN, bind LAN dan batasi CORS ke origin aplikasi. Jangan membuka port internet atau router forwarding.
- Gunakan jaringan Wi-Fi/hotspot privat yang sama, cek firewall Windows dan client isolation. Cari IP laptop dengan `ipconfig`. Jangan hardcode IP di frontend; gunakan URL relatif.
- Kamera browser tablet untuk scan QR umumnya memerlukan secure context (HTTPS atau localhost). IP LAN HTTP bukan localhost tablet. Sediakan ID + PIN sebagai fallback yang pasti bisa diuji; untuk scan kamera aktif gunakan HTTPS tepercaya di perangkat atau scanner USB yang bekerja sebagai keyboard. Jangan menonaktifkan keamanan browser. Gunakan webcam laptop untuk AI secara terpisah.
- Untuk demo HTTP LAN, hanya gunakan akun/data fiktif pada jaringan terisolasi. Untuk data nyata, wajib HTTPS tepercaya dan kebijakan keamanan yang sesuai. Server harus tetap menyala agar kiosk bekerja.

## B. Modul backend (usulan)
`auth`, `customers/cards`, `categories/pricing`, `deposits`, `review`, `ledger`, `audit`, `devices/providers`, `realtime`, `reports`.
Gunakan service layer agar aturan bisnis tidak tersebar di route, dan repository/ORM sesuai existing stack. SQLite foreign keys, migration versioning, constraints dan DB transaction nyata. Pertimbangkan WAL/busy timeout untuk dua client dan penulisan singkat; jangan mengandalkan in-memory state untuk saldo atau status final. Buat backup demo dan prosedur reset data yang eksplisit; jangan otomatis menghapus data saat startup.

## C. Entitas data usulan
| Entitas | Kolom/relasi inti |
|---|---|
| staff_users | id, username unik, password_hash, role, active |
| customers | id, customer_code unik, name, contact opsional, pin_hash, account_status, created_at |
| customer_cards | customer_id, qr_identifier unik acak, active/revoked, card_status, printed_at, printed_by; dukung rotasi |
| auth_sessions | principal, role, token digest/session ID, expires_at, revoked_at (sesuai metode auth) |
| categories | id, label, active, model_class mapping |
| price_versions | category_id, price_per_kg, effective_at, source/mode |
| deposit_sessions | id, customer_id, source_mode, status, revision, confirmed_revision, timestamps |
| deposit_items | id, session_id, capture_id unik dalam sesi, AI label/confidence asli, final_category_id, net_grams, price_snapshot, amount, review_state, measurement_ref |
| reviews | item/session ref, staff_id, action, before/after, reason, timestamp |
| transactions | id, session_id UNIQUE, customer_id, source_mode, total_grams, total_amount, receipt_code unik, completed_at |
| wallet_ledger | id, customer_id, transaction_id UNIQUE untuk kredit setoran, source_mode, amount, created_at |
| idempotency_records | actor/scope/key unik, request fingerprint, outcome/ref, timestamps |
| audit_events | actor, action, entity/ref, reason, metadata aman, created_at |
| device_state | mode, readiness, last_seen, error, calibration status; telemetry cepat tidak perlu disimpan seluruhnya |

QR memuat identifier acak non-rahasia, bukan PIN, kontak atau bearer login. Untuk mendukung cetak ulang, simpan identifier yang bisa direkonstruksi; pilihan sederhana demo: simpan identifier mentah sebagai lookup non-rahasia, lindungi akses DB/API, PIN tetap wajib. Bila implementasi memakai hash token, simpan payload terenkripsi secara terpisah atau desain rotasi eksplisit; hash saja tidak bisa dicetak ulang. Jangan mengklaim identitas fisik sudah terverifikasi hanya karena registrasi otomatis.

## D. Kontrak REST usulan (sesuaikan dengan existing API)
| Method dan endpoint | Aktor / fungsi |
|---|---|
| POST `/api/customers/register` | kiosk, buat akun aktif/QR dan sesi; idempotent |
| POST `/api/auth/customer/login` | kiosk, ID/QR + PIN |
| POST `/api/auth/staff/login` | staff, kredensial |
| GET `/api/auth/me`; POST `/api/auth/logout` | principal terkait |
| GET `/api/staff/customers` | staff, pencarian/pagination |
| GET `/api/staff/customers/{id}/card` | staff, data kartu/print layout |
| POST `/api/staff/customers/{id}/card/mark-printed` | staff, konfirmasi cetak |
| POST `/api/staff/customers/{id}/card/rotate` | staff berizin, audit penggantian |
| GET `/api/categories` | pengguna sah, kategori aktif |
| POST/PATCH `/api/staff/categories/...` | staff berizin, konfigurasi demo |
| POST `/api/deposits` | customer, buat sesi |
| GET `/api/deposits/{id}` | owner/staff berizin, snapshot sesi |
| POST `/api/deposits/{id}/items` | owner, kunci item dari capture server yang valid |
| POST `/api/deposits/{id}/confirm` | owner, konfirmasi revision; backend memicu finalisasi |
| POST `/api/deposits/{id}/cancel` | owner, sebelum commit |
| GET `/api/deposits/{id}/receipt` | owner/staff, hanya completed |
| GET `/api/staff/reviews` | staff, exception queue |
| POST `/api/staff/reviews/{id}/resolve` | staff, review valid/retry/reject + alasan |
| GET `/api/staff/transactions` | staff, riwayat dan filter |
| GET `/api/staff/reports/export` | staff, CSV |
| GET `/api/devices/status` | akses terbatas sesuai role |
| POST `/api/staff/simulation/...` | staff demo, konfigurasi skenario/capture |
| GET `/api/events` atau WS `/api/ws` | realtime terautentikasi, scope sesuai role/sesi |

Endpoint mutasi yang rawan retry menggunakan `Idempotency-Key`. Konfirmasi mengirim revision, bukan harga/total authoritative. HTTP error konsisten: validasi 422, autentikasi 401, role/ownership 403 (atau 404 untuk menyembunyikan resource), state conflict 409, sementara tidak tersedia 503. Jangan mengandalkan frontend untuk memeriksa hak akses.

## E. Autentikasi, privasi dan sinkronisasi
- Hash PIN dan password dengan KDF password yang sesuai (mis. Argon2id atau bcrypt sesuai stack); salt unik; jangan simpan PIN plaintext. PIN 6 digit tetap low entropy: rate limit, pembatasan percobaan, timeout, pesan gagal generik.
- Staff/customer role dipisah di backend. Staff session tidak bocor ke kiosk; cookie HttpOnly/SameSite dan Secure pada HTTPS bila memakai cookie, perlindungan CSRF untuk mutasi sesuai skema auth. Login seed demo berasal dari env/setup, jangan hardcode password nyata.
- Jangan mengirim daftar seluruh nasabah, QR identifier atau saldo pengguna lain ke kiosk. Batasi akses event per sesi/role. Jangan mencatat PIN, password, session token dalam log.
- Publish event setelah commit, mis. `customer.created`, `card.updated`, `deposit.updated`, `review.requested`, `transaction.completed`, `device.updated`. Sertakan entity ID/revision, bukan data rahasia. Reconnect selalu refetch snapshot otoritatif; polling fallback boleh.
- Backend adalah sumber kebenaran. Jangan tampilkan receipt dari optimistic UI. Dashboard bisa mengambil data ulang saat event masuk; jangan menduplikasi row karena event berulang.
