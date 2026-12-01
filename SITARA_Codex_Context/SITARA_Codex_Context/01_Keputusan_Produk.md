# 01 — Keputusan produk SITARA

## 1. Tujuan
SITARA adalah prototipe bank sampah mandiri berbasis AI dan timbangan digital. Nasabah melakukan registrasi, identifikasi, setoran, konfirmasi, dan menerima bukti digital. Petugas memonitor operasional, menangani pengecualian, mencetak kartu, dan mengelola data. Tujuan demo: memperlihatkan alur lengkap dan sinkronisasi nyata antar perangkat tanpa transaksi uang sungguhan.

## 2. Keputusan yang berlaku
| Topik | Keputusan |
|---|---|
| Nama | SITARA (bukan SITARA Vision sebagai nama antarmuka) |
| Perangkat | Tablet landscape milik bank sampah sebagai kiosk; laptop petugas sebagai dashboard, backend dan gateway hardware/AI |
| Urutan pengembangan | Software full-stack berfungsi dulu lewat Simulation Mode, baru hardware dan AI |
| Registrasi | Validasi input otomatis → ID unik → akun ACTIVE → QR digital terbit otomatis |
| Kartu fisik | Petugas mencetak melalui dashboard; nasabah sudah bisa setor sebelum kartu dicetak |
| Transaksi biasa | Conditional Auto-Approval setelah nasabah mengonfirmasi, tanpa approval petugas wajib |
| Confidence AI | Ambang awal ≥ 90% (0.90); nilai tepat 90% lolos, di bawahnya perlu penanganan |
| Pengecualian | Petugas meninjau klasifikasi rendah/unknown; berat tidak stabil wajib diukur ulang; tidak boleh meloloskan data invalid |
| Pembayaran | Simulasi saja; tidak ada transfer, cash-out, QRIS atau saldo uang sungguhan |
| Identitas visual | Minimalis, light forest-green/white/mint; UI Bahasa Indonesia |

## 3. Rekomendasi teknis untuk demo (boleh disesuaikan dengan workspace)
- React + Vite + strict TypeScript, Tailwind, React Router; gunakan komponen existing jika cocok. Recharts opsional.
- FastAPI + SQLite persisten di laptop, REST dan satu mekanisme realtime (SSE atau WebSocket sesuai kode yang sudah ada). Tidak harus menggunakan keduanya.
- Dua route utama: `/staff` dan `/kiosk`; backend bersama. Akses jaringan lokal, tidak wajib internet/cloud.
- Staff login dengan username/password; kiosk registrasi atau login dengan ID + PIN 6 digit, atau QR + PIN. QR mengidentifikasi akun, bukan otorisasi tunggal.
- Status akun terpisah dari status kartu. Usulkan `ACTIVE/SUSPENDED` dan `NOT_PRINTED/PRINTED`.
- Multi-item: satu kategori tiap siklus timbang, daftar item dalam satu sesi setoran. Snapshot harga saat item dikunci, hitung total di server.

## 4. Hal yang belum ditetapkan atau diverifikasi
- Daftar kelas AI final, mapping kelas ke kategori yang diterima, harga per kg resmi, target akurasi timbang, toleransi stabilitas, kebijakan pembulatan nilai final. Gunakan konfigurasi dan fixture demo berlabel, bukan klaim data resmi.
- Confidence 90% adalah ambang keputusan model, **bukan klaim akurasi 90%**. Uji model dengan data nyata nanti.
- Mekanisme pencetakan kartu fisik tergantung printer/browser; pencetakan berhasil harus dikonfirmasi petugas.
- Format ekspor Teachable Machine belum dipastikan. Load cell baru 20 kg/4 kabel dilaporkan; wiring warna, mounting, kalibrasi, dan stabilitas belum selesai.
- Kode frontend terbaru, dependency, database dan port belum diinspeksi. Codex harus mengaudit dahulu, jangan mengklaim fitur sudah ada.

## 5. Di luar scope MVP demo
Integrasi pembayaran riil, layanan perbankan, public cloud deployment, aplikasi mobile native, multi-cabang, OTP eksternal, pelatihan ulang AI, atau integrasi hardware lengkap sebelum workflow simulasi lolos tes. Jangan mengubah firmware Arduino yang sudah ada untuk tahap software-first.
