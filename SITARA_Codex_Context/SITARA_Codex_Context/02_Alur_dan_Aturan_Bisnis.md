# 02 — Alur dan aturan bisnis

## A. Registrasi dan kartu
1. Tablet menampilkan pilihan Nasabah Baru / Sudah Terdaftar. Registrasi meminta nama, kontak opsional, PIN 6 digit dan persetujuan pemrosesan data.
2. Backend memvalidasi input, menormalisasi data, melakukan pemeriksaan duplikasi yang memungkinkan, dan membatasi abuse. Nama tidak boleh menjadi unique key karena orang berbeda bisa bernama sama. Kontak opsional bukan bukti identitas; jika kemungkinan duplikasi nyata, tampilkan jalur pemulihan/petugas, jangan menautkan akun otomatis.
3. Dalam operasi DB atomik, buat customer ID unik, hash PIN, QR identifier acak unik, `account_status=ACTIVE`, `card_status=NOT_PRINTED`. Retry registrasi yang sama tidak membuat akun ganda.
4. Tampilkan ID dan QR digital pada tablet. Buat sesi nasabah yang sah setelah registrasi, sehingga nasabah bisa langsung memilih Mulai Setor tanpa memindai QR dari layar yang sama. QR dapat disimpan jika fitur memungkinkan.
5. Dashboard menerima data nasabah baru / antrean cetak. Petugas mengunduh kartu PDF atau membuka print layout, mencetak, lalu menandai kartu sudah dicetak. Cetak ulang tidak otomatis mengganti identitas QR. Penggantian QR (jika hilang) merupakan aksi berbeda yang mencabut identifier lama.
6. Login berikutnya dengan ID + PIN atau QR + PIN. Akun suspended tidak boleh login/setor. Sesi kiosk berakhir setelah transaksi selesai, batal, logout, atau timeout; bersihkan informasi pribadi pada layar.

## B. Kiosk dan setoran multi-item
1. Nasabah terautentikasi → mulai satu sesi setoran. Sesi baru punya ID dan source mode (`SIMULATION` atau kelak `HARDWARE`). Jangan mencampur mode dalam satu sesi.
2. Pastikan platform kosong, tare berhasil atau baseline siap. Untuk simulasi, gunakan pembacaan dari simulator. Saat hardware nyata: tare bukan kalibrasi; jika belum dikalibrasi, blokir transaksi nyata.
3. Tempatkan satu kategori sampah di platform; kamera mengklasifikasi dan timbangan menghasilkan net gram serta status stabil. Catat kelas AI asli dan confidence mentah.
4. Validasi per item: confidence ≥ 0.90, kategori terdaftar/aktif, satu kategori sesuai kebijakan, net gram positif dalam rentang valid dan stabil, sumber data siap. AI classifier satu label tidak menjamin objek tidak bercampur; jangan mengklaim deteksi campuran jika model belum mendukung.
5. Jika berat tidak stabil, tunggu atau timbang ulang; petugas tidak boleh mengesahkan berat invalid. Jika kategori tidak dikenali atau confidence < 0.90, minta pengulangan atau masukkan `NEEDS_REVIEW`. Petugas dapat mengonfirmasi kategori yang sudah benar tanpa mengubah nilai confidence asli, mengoreksi kategori yang valid dengan alasan audit, atau menolak item/sesi. Koreksi berat harus berasal dari penimbangan ulang yang valid. Review yang disetujui bukan auto-approval murni, tetapi jalur manual exception. Data lain tetap harus valid.
6. Backend menghitung nilai simulasi, mengunci snapshot kategori, net gram, harga per kg, nilai, sumber data, dan hasil review. Tambah item tepat satu kali, walau tombol ditekan berulang.
7. Angkat sampah, tunggu platform kembali kosong sebelum siklus berikutnya. Nasabah memilih tambah kategori lain atau menyelesaikan daftar. Jangan mengizinkan penimbangan ganda dari benda yang belum diangkat.
8. Ringkasan menampilkan seluruh item, net gram, kategori, harga simulasi, dan total. Nasabah dapat membatalkan atau mengonfirmasi. Kunci revisi daftar dan total saat konfirmasi. Jika ada perubahan nilai/kategori/berat setelah konfirmasi, batalkan persetujuan lama dan minta konfirmasi kembali.
9. Setelah nasabah menyetujui dan semua item valid atau sudah lolos review pengecualian, finalisasi otomatis di backend. Tidak ada antrean approval rutin petugas. Tampilkan bukti dan saldo simulasi hanya setelah DB berhasil commit.

## C. Aturan nilai dan finalisasi
- Harga berasal dari konfigurasi server, bukan input client. Gunakan snapshot harga yang berlaku saat item dikunci; perubahan harga berikutnya tidak mengubah item terkunci. Jika kebijakan harga mengharuskan perubahan, buat revisi dan minta persetujuan ulang.
- Formula dasar nilai simulasi = net gram × harga per kg / 1000. Simpan gram dan nominal rupiah sebagai integer bila resolusi gram dipilih; perhitungan decimal/integer, bukan float uang. Usulan sementara untuk demo: pembulatan half-up per item ke rupiah, lalu jumlahkan. Dokumentasikan dan tes; bukan kebijakan resmi.
- Backend validasi sesi/aktor/role, status, versi konfirmasi, kepemilikan, validitas setiap item, harga snapshot dan idempotency key. Jangan mempercayai total atau confidence yang dikirim dari browser tanpa validasi/sumber yang diotorisasi.
- Dalam satu transaksi DB: buat transaksi setoran unik untuk sesi, simpan item final, satu kredit `wallet_ledger` simulasi, dan ubah status sesi menjadi `COMPLETED`. Saldo diturunkan dari ledger atau diperbarui secara atomik bila disimpan sebagai cache.
- Gunakan unique constraint atas session ID transaksi dan referensi kredit ledger. Idempotency key yang diulang dengan payload/revisi sama mengembalikan hasil lama; key yang sama dengan payload berbeda ditolak. Retry setelah timeout menggunakan key sama; rekonsiliasi status sebelum menyatakan gagal.
- Jika backend/DB tidak tersedia, tetap pending atau status terakhir yang dapat diverifikasi; jangan tampilkan sukses atau menambah saldo lokal. Jika commit sebenarnya sudah terjadi, retry harus mengembalikan receipt yang sama, tidak menggandakan kredit.
- Transaksi `REJECTED`/`CANCELLED` tidak dikreditkan. Catat alasan, aktor, waktu. Setelah `COMPLETED`, jangan ubah transaksi historis melalui UI biasa; koreksi pasca-finalisasi di luar scope demo.
- Semua nilai, saldo, transaksi dan receipt demo diberi label **SIMULASI — bukan uang sungguhan**.

## D. State machine usulan (sesuaikan nama dengan kode)
| Status sesi | Makna / transisi |
|---|---|
| `DRAFT` | sesi terbuka, tare dan item collection → `NEEDS_REVIEW` atau `READY_CONFIRM` |
| `NEEDS_REVIEW` | item/sesi membutuhkan peninjauan; hasil valid → `DRAFT`/`READY_CONFIRM`; penolakan → `REJECTED` bila sesi ditolak |
| `READY_CONFIRM` | semua item lolos, ringkasan siap → `CUSTOMER_CONFIRMED` atau `CANCELLED`; edit → `DRAFT` |
| `CUSTOMER_CONFIRMED` | nasabah mengonfirmasi versi snapshot tertentu → `FINALIZING`; edit sebelum finalisasi → `READY_CONFIRM` dengan revisi baru |
| `FINALIZING` | operasi commit sedang berjalan atau hasil belum pasti; retry/reconciliation aman → `COMPLETED` |
| `COMPLETED` | transaksi dan kredit tersimpan atomik; terminal |
| `REJECTED` / `CANCELLED` | ditolak/dibatalkan sebelum finalisasi, tanpa kredit; terminal |

State item usulan: `CAPTURED`, `NEEDS_REVIEW`, `VALIDATED`, `REJECTED`, `LOCKED`. Status review disimpan terpisah (mis. `AUTO_VALIDATED`, `STAFF_VERIFIED`, `STAFF_CORRECTED`) agar audit tidak mengubah skor asli. Perubahan state hanya melalui backend; transisi yang tidak diizinkan ditolak. `FINALIZING` harus dapat dipulihkan, tidak menjadi status macet permanen. Jika pembatalan bersaing dengan finalisasi, transaksi DB menentukan satu hasil konsisten.
