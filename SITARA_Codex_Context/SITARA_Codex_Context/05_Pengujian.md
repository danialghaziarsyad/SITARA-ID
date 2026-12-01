# 05 — Acceptance criteria dan checklist implementasi

## Tahapan yang direkomendasikan
1. Audit repository: existing routes, package manager, dependency, UI, backend dan storage; catat apa yang dipertahankan. Gunakan perubahan bertahap, jangan menimpa kode/firmware tanpa alasan.
2. Backend: migration, auth, role, registrasi otomatis, QR dan kartu; persistence test.
3. Implementasikan simulator dan state machine setoran, review, pricing snapshot, finalisasi/ledger atomik, anti-duplikasi.
4. Sambungkan UI staff/kiosk ke API; realtime dan reconnect; hapus mock yang menghalangi alur nyata.
5. E2E, build, typecheck, test backend; dokumentasikan startup, seed demo, akses LAN, batasan dan backlog hardware.

## Test matrix minimal
| ID | Skenario | Hasil yang diwajibkan |
|---|---|---|
| R01 | Registrasi input valid | ACTIVE, ID dan QR unik, NOT_PRINTED, sesi aktif; langsung setor |
| R02 | Registrasi tidak valid/ulang | Pesan validasi; retry request sama tidak membuat akun ganda; nama sama saja bukan duplikasi |
| R03 | Cetak/unduh kartu | QR sesuai nasabah; PIN tidak muncul; status berubah setelah konfirmasi petugas |
| R04 | Cetak ulang/rotasi QR | Cetak ulang mempertahankan identifier; rotasi membatalkan identifier lama |
| A01 | Login ID/QR + PIN valid/salah | Akses hanya dengan PIN benar; pembatasan percobaan; QR tanpa PIN tidak login |
| A02 | Customer akses resource staff/akun lain | Ditolak oleh backend, termasuk realtime events |
| A03 | Sesi kiosk timeout/logout | Data sebelumnya hilang dari layar, resource terlindungi |
| D01 | Confidence 0.90, berat valid, kategori aktif | Item lolos otomatis; konfirmasi nasabah → COMPLETED tanpa staff approval |
| D02 | Confidence 0.89/unknown | Review atau retry; tidak auto-finalize |
| D03 | Staff memverifikasi hasil tanpa koreksi | Boleh lanjut jika kategori dan berat valid; tidak otomatis ditolak hanya karena tidak berubah |
| D04 | Staff koreksi kategori | Alasan audit, harga/total dihitung ulang, nasabah mengonfirmasi revisi terbaru |
| D05 | Berat unstable/0/negatif/di luar batas | Tidak bisa dikunci; timbang ulang; staff tidak dapat bypass |
| D06 | Multi-item | Satu item per capture, platform harus kosong sebelum item berikutnya, ringkasan total sesuai |
| D07 | Nasabah batal / staff tolak sesi | CANCELLED/REJECTED, tanpa kredit, alasan tercatat |
| D08 | Harga berubah setelah item dikunci | Snapshot tidak berubah; jika direvisi, konfirmasi lama tidak berlaku |
| F01 | Double-click konfirmasi/retry | Satu transaksi dan satu ledger credit, receipt sama |
| F02 | Dua request finalisasi serentak | Unique constraint + transaksi DB mencegah double credit |
| F03 | Timeout sesudah commit | Retry key sama mengembalikan receipt yang sama |
| F04 | DB error sebelum commit | Tidak ada partial credit/COMPLETED; tetap pending atau state aman; retry memungkinkan |
| F05 | Key sama dengan payload berbeda | 409 atau error kontrak yang konsisten |
| F06 | Restart backend | Nasabah, status kartu, riwayat dan saldo tetap tersedia; sesi pending dapat dipulihkan |
| S01 | Simulasi vs hardware | Badge benar; tidak ada data demo dianggap nyata; hardware belum siap tidak bisa transaksi |
| S02 | Realtime dua browser dan reconnect | Registrasi, status review, transaksi dan receipt sinkron; refetch setelah putus |
| U01 | Tablet LAN + staff laptop | Keduanya mengakses backend yang sama; ID + PIN berfungsi tanpa camera browser |
| U02 | Layar loading/error/empty/disconnect | Informasi jelas dan tindakan retry/batal sesuai status; tidak ada sukses palsu |

## Bukti penyelesaian yang harus dilaporkan Codex
- Daftar berkas/fitur yang diimplementasikan dan migration yang dipakai.
- Perintah startup backend dan frontend yang benar untuk repository aktual (Windows/PowerShell bila relevan), langkah seed akun dan data demo, URL laptop/tablet, cara stop server.
- Hasil test backend, test UI/E2E jika tersedia, typecheck dan production build. Catat perintah, jumlah pass/fail dan tes yang belum dijalankan; jangan mengklaim lulus tanpa menjalankan.
- Satu walkthrough demo: registrasi otomatis → QR tampil → antrean cetak staff → login/setor multi-item → confidence tepat 90% → konfirmasi → saldo simulasi bertambah sekali → receipt → dashboard diperbarui. Ulang dengan confidence 89%, berat tidak stabil, retry setelah timeout.
- Catat blocker nyata, asumsi, harga/kategori fixture, limitasi LAN/QR scan, dan pekerjaan hardware selanjutnya.
