# 04 — UI, simulator dan integrasi hardware

## A. Tampilan dan UX
Gunakan UI UX Pro Max jika skill sudah tersedia; jangan instal ulang tanpa kebutuhan. Desain detail didelegasikan ke Codex, tetapi pertahankan arah minimalis profesional, bukan dashboard gelap. Usulan token: sidebar `#174A36`, background `#F5F8F5`, card `#FFFFFF`, mint `#E3F2E9`, text `#17352A`, secondary `#526B5F`, border `#DCE7E0`, chart `#167A57`, warning `#92400E`, error `#B42318`. Kontras, keyboard focus, label form dan error yang terbaca; status tidak hanya dibedakan dengan warna.

### Staff portal `/staff`
- Login staff; Overview: ringkasan transaksi, jumlah nasabah, berat, status perangkat, Perlu Perhatian.
- Live Monitoring: kamera di kiri, kategori/confidence/berat di kanan; detail RAW/FILTERED pada diagnostics, bukan fokus transaksi.
- Data Nasabah: pencarian, profil, ID, status, riwayat; registrasi baru otomatis muncul tanpa tombol approval.
- Kartu Nasabah: antrean belum cetak, preview kartu, print/download PDF bila tersedia, tandai dicetak, cetak ulang.
- Perlu Perhatian: kasus confidence rendah/unknown, ukur ulang, koreksi atau tolak beralasan. Tidak ada antrean approval transaksi normal.
- Riwayat Transaksi, Kategori & Harga Simulasi, Laporan/CSV, Perangkat & Kalibrasi, Pengaturan. Boleh mengelompokkan menu agar sidebar tidak terlalu panjang.

### Customer kiosk `/kiosk`
Landscape tablet, besar dan mudah disentuh (target minimal sekitar 44 px), satu tindakan utama per layar, navigasi singkat. Landing → nasabah baru/sudah terdaftar → registrasi sukses (ID + QR + tombol mulai setor) atau login → instruksi platform kosong/tare → tempatkan satu kategori → hasil identifikasi/berat → tambah item → angkat sampah/tambah jenis atau ringkasan → konfirmasi → proses finalisasi → receipt/saldo simulasi → logout/landing. Beri jalur batal, retry, menunggu petugas dan kegagalan koneksi. Jangan menampilkan data pribadi lama saat sesi berakhir. Tampilkan QR digital dan status cetak kartu terpisah. Jangan minta QR untuk langsung lanjut dari registrasi yang telah membuat sesi.

## B. Simulation Mode — harus fungsional sekarang
- Mode eksplisit dan badge konsisten di kedua portal; simulator menghasilkan capture yang sama kontraknya dengan hardware. Semua transaksi/saldo simulasi diberi label; ledger dipisah berdasarkan mode, kelak hardware belum otomatis berarti pembayaran nyata.
- Kontrol simulator di staff/test interface: kategori, confidence (termasuk 89%, 90%, 91%), net grams, stable/unstable, platform empty, device connected/disconnected, unknown, calibration-required untuk skenario hardware, serta kegagalan backend terkontrol untuk tes.
- Jangan biarkan kiosk biasa memilih harga atau memalsukan capture. Backend membuat capture ID, validasi, dan menyimpan snapshot. Simulator juga menjalankan state machine sebenarnya; bukan sekadar mock UI atau array data hardcoded.
- Mode tidak dapat diubah saat ada sesi aktif kecuali sesi ditutup secara aman. Hardware mode yang belum diimplementasikan tampil tidak tersedia; jangan pura-pura hardware connected.

## C. Kontrak adapter yang disarankan
`WeightProvider` → `raw_counts`, `filtered_counts`, `net_grams` (null bila belum kalibrasi), `stable`, `platform_empty`, `calibrated`, `connected`, `timestamp`, `capture_id`.
`ClassificationProvider` → `label`, `confidence` (0..1), `model_version`, `timestamp`, `capture_id`, `connected`.
`CameraProvider` → preview/health; frame dan preview jangan dicampur dalam stream JSON event berat.
`SimulationProvider` mengimplementasikan kontrak di atas sekarang. Adapter nyata kemudian dapat menambahkan serial, camera capture, model inference tanpa mengubah aturan transaksi. Pastikan freshness capture dan hubungkan hasil AI dengan pengukuran yang sama; data stale tidak boleh lolos.

## D. Hardware — konteks, bukan tugas implementasi tahap ini
- ESP32 DevKit / ESP32 Dev Module, HX711 dan load cell 20 kg 4 kabel (berdasarkan informasi terakhir, model baru belum diverifikasi).
- Rencana pin: HX711 DOUT GPIO32, SCK GPIO33, VCC 3.3V, GND bersama. USB serial ke laptop, 115200 baud usulan/konfigurasi sebelumnya. Verifikasi rangkaian aktual sebelum memakai pinout ini.
- RAW log terdahulu bergerak -285097 → -283088 dalam ~191 s ketika sensor belum terpasang di dudukan; drift +2009 counts. Tidak membuktikan komponen rusak dan belum bisa dikonversi ke gram tanpa faktor kalibrasi. Filter hanya menghaluskan, tare tidak menghilangkan drift.
- Mounting dan kalibrasi dengan massa referensi perlu diselesaikan sebelum penimbangan nyata. Jangan membuat calibration factor fiktif, jangan mengubah firmware, jangan menyatakan perangkat siap dari data simulasi.
- AI berjalan di laptop, bukan ESP32. Rencana webcam USB UVC + Python/OpenCV + model Google Teachable Machine. Format model, ukuran input, normalisasi, kelas dan confidence perlu diperiksa dari ekspor yang sebenarnya. Jangan mengasumsikan runtime TensorFlow tertentu sebelum melihat model.
- Kelak pySerial membaca ESP32 dengan reconnect, timeout, parsing terstruktur; serial protocol final belum ditetapkan. Jika Arduino Serial Monitor membuka COM port, backend mungkin tidak bisa mengaksesnya bersamaan. Jadikan COM port konfigurasi, bukan hardcode COM6.
