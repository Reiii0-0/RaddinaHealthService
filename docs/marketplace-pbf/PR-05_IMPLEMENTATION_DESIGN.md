# PR-05: penerimaan faktur dari SP marketplace

## Batas kerja

Menerima faktur untuk satu SP marketplace, termasuk penerimaan sebagian, beberapa batch dalam satu faktur, progres sisa di Pesanan terbaru, dan retry yang tidak menggandakan stok. Jalur `POST /api/v1/invoices` untuk faktur manual tetap menjadi jalur terpisah.

## Predikat selesai yang dapat diuji

Dengan kebutuhan 100 kotak, SP A 60 kotak, SP B 40 kotak, dan 100 tablet per kotak:

1. Konteks SP A menampilkan 60 kotak tersisa dan jumlah faktur baru belum terisi.
2. Faktur 45 kotak menambah stok 4.500 tablet; progres A tersisa 15, B tersisa 40, total menunggu 55.
3. Pengulangan payload dan `Idempotency-Key` yang sama mengembalikan faktur yang sama dan tidak membuat batch, baris faktur, atau kartu stok baru.
4. Faktur berbeda 15 kotak menambah stok total menjadi 6.000 tablet; A lengkap, B tersisa 40, total menunggu 40.
5. Dua posting yang masing-masing melebihi sisa tidak dapat membuat jumlah diterima melampaui jumlah SP.
6. Uji regresi menunjukkan jalur faktur manual tetap menambah stok satu kali tanpa tautan SP.
7. UI membuka form dari Pesanan terbaru, menampilkan snapshot SP dan progres terkini, serta memungkinkan satu baris SP dibagi ke beberapa batch.

## Bentuk data

- `pbf_invoices.purchase_order_id` nullable, menunjuk SP asal hanya untuk penerimaan marketplace.
- `pbf_invoice_items.purchase_order_item_id` nullable, menautkan setiap batch ke baris SP asal.
- Tabel receipt attempt menyimpan kunci idempotensi unik, hash payload ternormalisasi, SP, faktur hasil, dan progres saat commit.
- Baris SP yang sudah ada menjadi snapshot jumlah, nama kemasan, faktor konversi, dan harga penawaran. Perubahan katalog setelah SP terbit tidak mengubah snapshot tersebut. Penerimaan menolak snapshot yang tak lagi cocok dengan konversi aktif.
- Progres selalu dihitung dari jumlah baris faktur yang benar-benar tertaut pada baris SP, bukan status email, pembayaran, atau penjualan.

Contoh request receipt: `invoiceNumber`, `invoiceDate`, `dueDate`, `items[]` berisi `purchaseOrderItemId`, `batchNumber`, `expiryDate`, `qtyInUom`, dan `purchasePricePerUom`. Pemasok, obat, satuan, dan faktor konversi diambil dari SP tersimpan.

## Keputusan arsitektur

1. **Posting stok tetap dimiliki InvoicesService.** Memindahkan penulisan batch dan stock card ke ProcurementService akan membuat dua pemilik transaksi stok. Receipt memvalidasi SP lalu memakai alur posting faktur yang sama.
2. **Controller receipt berada dalam InvoicesModule dengan path Procurement.** InvoicesModule tidak mengimpor ProcurementModule sehingga menghindari siklus modul; path mengikuti kontrak `/api/v1/procurement/purchase-orders/:id/receipts`.
3. **Idempotensi berdasar hasil tersimpan.** Lock transaksi pada kunci dan hash payload membuat replay mengembalikan invoice ID dan progres saat posting. Kunci sama dengan payload berbeda berkonflik. Faktur, item, batch, stock card, tautan SP, dan hasil retry commit bersama.
4. **Penguncian urut.** Kunci receipt, kunci nomor faktur, baris SP dalam urutan ID, lalu baris obat dalam urutan ID. Jumlah semua batch untuk baris SP dijumlahkan sebelum memeriksa sisa.
5. **UI memakai halaman Faktur masuk yang sudah ada.** `?purchaseOrderId=` membuka konteks dari Pesanan terbaru. Pemasok dan snapshot barang dikunci, jumlah aktual kosong, harga aktual dapat dikoreksi, dan petugas dapat menambah batch untuk baris SP yang sama.
6. **Progres pada kebutuhan dijumlahkan per supplier.** Grup SP menampilkan diterima/menunggu dari invoice items tertaut, sehingga 45+15 dari A tidak menutup sisa B.
7. **Percobaan retry bertahan sampai hasil dapat dipastikan.** Tab menyimpan payload dan `Idempotency-Key` di `sessionStorage` sebelum POST. Kunci dihapus hanya setelah respons sukses lolos pemeriksaan bentuk atau server memberi penolakan transaksi yang pasti; 401/403, kegagalan jaringan, respons 2xx yang terpotong, dan konflik kunci mempertahankan percobaan.
8. **Konflik ED batch dapat dikoreksi.** Penolakan saat nomor batch sudah ada dengan ED berbeda memakai `RECEIPT_BATCH_CONFLICT`, sehingga UI membuka kembali isian dan membuat kunci baru setelah petugas memperbaiki data.
9. **Harga kosong ditolak di server.** Konversi angka implisit tidak boleh mengubah string kosong menjadi harga Rp0; hanya angka nol eksplisit yang valid.

## Worklist dan bukti

1. Tambah skema, constraint dan kontrak bersama. Periksa Drizzle terhadap seluruh kolom saat ini.
2. Tambah GET konteks receipt, validasi akses OWNER/PHARMACIST, POST receipt idempotent, dan progres pada query kebutuhan serta detail faktur.
3. Tambah UI pembuka dari Pesanan terbaru, konteks SP, input multi-batch, retry aman dan refresh progres. Pisahkan state panel dengan kunci SP; hapus hanya attempt yang kuncinya sama dengan respons.
4. Tambah uji perilaku: 45+replay+15, beberapa batch, konflik payload/kunci/nomor/ED, harga kosong, kelebihan jumlah, item lintas SP, konversi berubah, akses, rollback, konkurensi, dan regresi faktur manual.
5. Jalankan typecheck, build, suite backend, migrasi dari baseline PR4, Impeccable detector dan verifikasi UI headless pada 1440x900, 1280x800, dan 768x1024. Catat batas bukti yang tidak dapat dijalankan.

## Jejak keputusan

Detail keputusan dan hasil verifikasi dicatat berurutan pada `docs/marketplace-pbf/decisions.tsv`.
