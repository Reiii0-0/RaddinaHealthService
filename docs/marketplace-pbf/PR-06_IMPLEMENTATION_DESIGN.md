# PR-06: verifikasi alur marketplace sampai kasir

## Batas kerja

PR-06 menutup tahap E2E marketplace PBF. Perubahan menambah pemeriksaan perilaku penjualan atas stok yang diterima pada PR-05, serta harness browser headless Brave untuk menyiapkan data lokal dan menyimpan bukti tampilan. Skenario menemukan dan memperbaiki satu masalah UI checkout: efek modal menghapus struk saat kunci percobaan direset setelah respons sukses. Tidak ada perubahan skema database atau kontrak API.

## Predikat selesai

Predikat dianggap terpenuhi bila semua kondisi berikut terbukti pada database sementara lokal:

1. Dua penawaran PBF untuk kebutuhan 100 kotak dapat dipublikasikan, lalu dipilih dengan alokasi A 60 dan B 40.
2. Dua SP terbit; penerimaan 45 lalu 15 kotak untuk PBF A menghasilkan 6.000 tablet, sementara PBF B masih menunggu 40 kotak.
3. Kasir menjual satu kotak (100 tablet) dari stok yang diterima. Preview FEFO dan checkout memakai harga serta faktor konversi yang dikonfirmasi server.
4. Respons checkout menunjuk batch yang sama dengan preview, transaksi memiliki satu struk, dan kartu stok hanya mencatat pengeluaran 100 tablet.
5. Stok A setelah penjualan tepat 5.900 tablet; jumlah penerimaan faktur tetap 6.000 tablet. Replay kunci checkout yang sama tidak membuat transaksi atau kartu stok kedua.
6. Skenario browser dijalankan memakai `/usr/bin/brave` dengan `headless: true`; screenshot memperlihatkan penawaran, review, pesanan, penerimaan sebagian dan lengkap, checkout, struk, serta kartu stok.
7. Typecheck, build, seluruh E2E/coverage, dan pemeriksaan Impeccable lulus pada revisi hasil merge. Semua URL aplikasi dan database yang dipakai runner harus loopback; email SP hanya diterima sink SMTP lokal.

## Urutan kerja dan checkpoint

1. **Landasan.** Kontrak checkout bersumber dari `shared/api-contracts.ts`; skema transaksi, batch, alokasi, dan kartu stok bersumber dari `backend/src/db/schema.ts`. Hindari edit skema atau kontrak bersama.
2. **Skenario API.** Tambahkan checkout pada tes penerimaan 45+15 yang sama, karena tiap `beforeEach` mengosongkan data. Bandingkan alokasi FEFO checkout dengan preview, lalu buktikan stok dan kartu stok.
3. **Harness browser.** Jalankan fixture pada database sementara dengan alamat PostgreSQL yang tervalidasi tanpa query override, bind backend dan Vite ke `127.0.0.1`, buka UI melalui Brave headless, dan simpan screenshot per tahap dalam `docs/marketplace-pbf/evidence/pr06/`.
4. **Verifikasi sebelum merge.** Jalankan tes target, lint visual Impeccable, build, typecheck, review independen, lalu buka dan gabungkan PR bernama `marketplace-pbf-pr06`.
5. **Verifikasi sesudah merge.** Jalankan seluruh suite di `main`, ulangi screenshot headless dari awal dengan database sementara baru, dan cocokkan bukti dengan predikat selesai.

### Throughput checkpoint

- **Langkah pemblokir:** periksa kontrak checkout, urutan FEFO, format kartu stok, dan guard database lokal sebelum mengubah test atau menjalankan stack.
- **Alur independen:** tes backend dan harness screenshot berada pada berkas terpisah; parent mengintegrasikan, menjalankan bukti lokal, dan memeriksa diff.
- **Shared mutable state:** semua proses memakai branch/worktree `marketplace-pbf-pr06`; database dibuat dengan prefix `rhs_test_` dan dibuang setelah run. Screenshot ditulis ke folder sementara dan dipindahkan ke bukti proyek hanya setelah seluruh alur berhasil.
- **Decomposition terkecil yang aman:** satu tes integrasi backend ditambah satu harness Brave headless. Perubahan runtime dibatasi pada penyimpanan state struk checkout dan opsi host bind; tidak ada modul atau migrasi database baru.

## Manifest screenshot

Screenshot menangkap data aplikasi, bukan mockup:

- `00-impor-csv-mapping.png`: baris CSV asli setelah pemetaan obat dan kemasan di UI impor.
- `01-marketplace-offers.png`: penawaran PBF A dan B pada katalog.
- `02-review-60-40.png`: review kebutuhan 100 kotak dengan alokasi 60/40.
- `03-pesanan-terbaru.png`: dua SP terbit; rincian A 0/60 dan B 0/40 terbuka.
- `04-terima-45-sisa-15-40.png`: progres A 45/60, sisa A 15, B masih 40.
- `05-terima-faktur-lengkap-a60.png`: faktur kedua A tersimpan; halaman faktur menunjukkan 60/60 dan dua penerimaan 45 + 15.
- `06-pesanan-lengkap-a60-b40.png`: setelah A lengkap, Pesanan terbaru menunjukkan A 60/60 dan B 0/40.
- `07-kasir-keranjang.png`: satu Kotak, total terverifikasi, dan stok cukup.
- `08-struk-kasir.png`: pembayaran berhasil dan nomor struk.
- `09-kartu-stok-setelah-jual.png`: kartu stok mencatat masuk faktur dan keluar penjualan.

## Hasil dan batas bukti

### Sebelum merge

- Suite `marketplace-purchase-orders.e2e-spec.ts`: 8/8 tes lulus pada database sementara.
- Brave 158 headless menjalankan alur UI dari unggah, pemetaan, dan publikasi CSV kedua PBF hingga kartu stok. Sepuluh screenshot disimpan di `docs/marketplace-pbf/evidence/pr06/`.
- Skenario mencatat alokasi PBF A/B 60/40; penerimaan A 45 lalu 15; PBF B tetap 0/40; pembelian kasir satu Kotak (100 Tablet); stok masuk 6.000, keluar 100, saldo akhir 5.900.
- Screenshot diambil pada 1440×900. Pemeriksaan overflow pada setiap state yang difoto lolos di 1440×900, 1280×800, dan 768×1024.
- Runner menolak URL dengan query/hash, host selain loopback, database sumber selain `/raddina_health_db`, atau protokol selain PostgreSQL. Backend dan Vite hanya bind ke `127.0.0.1`.
- Jika Brave gagal, screenshot lama tetap utuh; hasil baru disalin dari staging saat kesepuluh gambar sudah tersedia.
- Database `rhs_test_pr06_visual_*`, upload sementara, dan proses server lokal dibersihkan setelah run. Email SP diterima sink SMTP lokal dengan domain `.invalid`.

### Screenshot hasil run

| Berkas | Bukti |
| --- | --- |
| `00-impor-csv-mapping.png` | CSV tampil di pratinjau setelah obat dan kemasan dipetakan. |
| `01-marketplace-offers.png` | Dua penawaran tersedia; kebutuhan 10.000 tablet dibagi 6.000 dan 4.000 tablet. |
| `02-review-60-40.png` | Review draf menampilkan 60 Kotak dan 40 Kotak, total Rp2.040.000. |
| `03-pesanan-terbaru.png` | Dua SP terbit; rincian terbuka menunjukkan A 0/60 dan B 0/40. |
| `04-terima-45-sisa-15-40.png` | Setelah faktur pertama, A 45 diterima dan 15 menunggu; B tetap menunggu 40. |
| `05-terima-faktur-lengkap-a60.png` | Faktur kedua A tersimpan; halaman faktur menunjukkan 60/60 dan dua faktur 45 + 15. |
| `06-pesanan-lengkap-a60-b40.png` | Setelah A lengkap, Pesanan terbaru menunjukkan A 60/60 dan B 0/40. |
| `07-kasir-keranjang.png` | Keranjang kasir berisi satu Kotak dengan harga server terverifikasi. |
| `08-struk-kasir.png` | Struk memuat satu Kotak, 100 Tablet dari lot hasil penerimaan, dan Rp1.000. |
| `09-kartu-stok-setelah-jual.png` | Kartu stok mencatat keluar 100 Tablet dan saldo 5.900 Tablet. |

Semua file CSV kedua PBF, pemetaan kemasan, dan publikasi dijalankan melalui UI. Uji email ke PBF eksternal tidak dilakukan. Uji visual memakai sink SMTP lokal; tes backend memakai mock email.
