# Flowchart SITARA terbaru

Empat diagram ini menggantikan alur lama yang mewajibkan approval registrasi, dual confirmation transaksi, dan cloud. PNG untuk dibaca/dipakai presentasi; SVG adalah sumber vektor yang dapat dibuka dan diedit di editor teks atau editor vektor. Kedua format memuat alur yang sama.

Diagram transaksi merangkum jalur normal dan pengecualian; untuk multi-item, ulangi siklus validasi item sesuai diagram kiosk. Staff boleh menyatakan kategori valid tanpa koreksi, tetapi tidak boleh meloloskan berat invalid. Jika daftar berubah setelah nasabah menyetujui, konfirmasi revisi terbaru wajib. Backend retry dengan idempotency key sama mencakup rekonsiliasi jika commit sebenarnya sudah berhasil. Penolakan satu item dapat diikuti retry atau pembatalan; penolakan sesi tidak memberi kredit. Rujukan aturan lengkap: `../02_Alur_dan_Aturan_Bisnis.md`.
