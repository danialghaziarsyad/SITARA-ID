# SITARA — Paket konteks pengembangan Codex
**Baseline rancangan: 1 Desember 2026 | Software-first, demo lokal**

Paket ini adalah spesifikasi dan bahan konteks, bukan aplikasi yang sudah berjalan. Disusun dari keputusan percakapan terakhir mengenai registrasi otomatis, kiosk nasabah, dashboard petugas, dan transaksi simulasi. Nama produk: **SITARA**.

## Cara memakai di VS Code
1. Ekstrak ZIP. Salin folder `SITARA_Codex_Context` ke dalam root workspace SITARA (sejajar dengan `src`, `package.json`, atau direktori backend jika sudah ada). Jangan menimpa berkas proyek yang sudah ada.
2. Buka workspace SITARA di VS Code. Buka chat Codex, pastikan konteks workspace aktif. Bila skill `ui-ux-pro-max` tersedia, gunakan untuk bagian UI.
3. Salin seluruh isi `PROMPT_CODEX.md` ke Codex. Minta Codex membaca folder ini dan memeriksa kode yang sudah ada sebelum mengubahnya.
4. Jalankan aplikasi sesuai README yang dibuat/diperbarui Codex. Uji dua browser/perangkat; jalankan checklist di `05_Pengujian.md`.

## Isi paket dan urutan baca
| Berkas | Isi |
|---|---|
| `01_Keputusan_Produk.md` | Keputusan yang sudah disepakati, scope dan hal yang belum ditetapkan |
| `02_Alur_dan_Aturan_Bisnis.md` | Registrasi, identifikasi, multi-item, validasi, saldo simulasi dan status |
| `03_Arsitektur_Backend.md` | Arsitektur, skema data, API, keamanan, sinkronisasi, akses LAN |
| `04_UI_dan_Integrasi.md` | UI petugas/kiosk, simulasi, adapter AI dan ESP32 |
| `05_Pengujian.md` | Acceptance criteria dan pengujian end-to-end |
| `PROMPT_CODEX.md` | Prompt siap salin untuk implementasi |
| `flowcharts/` | Empat diagram dalam PNG dan SVG (sumber vektor yang bisa diedit) |

## Prioritas apabila ada konflik
Keputusan terbaru dalam `01_Keputusan_Produk.md` dan aturan dalam `02_Alur_dan_Aturan_Bisnis.md` menggantikan flowchart lama *SITARA Vision v3 / Dual Confirmation*. Diagram baru adalah ringkasan visual; dokumen aturan bisnis menjadi rujukan detail. Rancangan API, skema dan metode teknis adalah rekomendasi implementasi, bukan bukti bahwa fitur sudah ada. Pertahankan komponen kode yang sudah cocok; bila ada konflik atau asumsi penting, laporkan sebelum/ketika mengimplementasikannya.

## Ringkasan perubahan dari rancangan lama
- Registrasi tidak lagi PENDING menunggu petugas: akun aktif dan QR digital tersedia setelah data valid.
- Petugas mencetak kartu fisik; pencetakan tidak mengunci akun.
- Setoran normal tidak menunggu persetujuan petugas: confidence AI minimal 90%, berat valid/stabil, kategori valid, dan konfirmasi nasabah.
- Kasus AI meragukan masuk review pengecualian, bukan persetujuan rutin. Berat tidak stabil harus diukur ulang.
- Semua saldo, harga, bukti dan pembayaran adalah simulasi. Backend lokal menggantikan cloud wajib untuk demo.
- Validasi akhir, transaksi atomik, audit dan anti-duplikasi tetap dipertahankan.

**Batasan:** source code Codex terbaru belum diperiksa oleh penyusun paket. Spesifikasi hardware belum tervalidasi dan tidak ada faktor kalibrasi final. Tidak ada akun, harga resmi, model AI, atau database nyata yang disertakan.
