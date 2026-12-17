# PR-04 Marketplace PBF: review, penerbitan, dan pemulihan email

## Tujuan dan batas

Meneruskan pilihan terverifikasi PR-03 menjadi satu kebutuhan pembelian dengan satu SP per PBF. Apoteker melihat draf dan subtotal yang dihitung server, menerbitkan SP, lalu dapat membuka kebutuhan dan SP sesudah reload. Hasil email dicatat per SP; penerimaan faktur dan mutasi stok tetap menjadi PR-05.

Kontrak sumber: `docs/reports/marketplace-pbf-mvp/KONTRAK_REVIEW_DAN_PENERBITAN_SP_TAHAP_4.md`, backlog Tahap 4–5, dan kontrak pilihan Tahap 3.

## Bentuk pemanggil dan data

```text
POST /api/v1/procurement/marketplace-requests/review
GET  /api/v1/procurement/marketplace-requests/reviews/:token
POST /api/v1/procurement/marketplace-requests/issue
GET  /api/v1/procurement/marketplace-requests
GET  /api/v1/procurement/marketplace-requests/:requestId
POST /api/v1/procurement/purchase-orders/:purchaseOrderId/resend
```

- Review menerima `origin`, kebutuhan dasar, dan versi penawaran + jumlah kemasan. PBF, nama, harga, pengali, isi kemasan, serta subtotal dibaca ulang dari snapshot katalog dan dihitung server.
- Token review acak disimpan sebagai hash bersama snapshot review dan pemiliknya. GET token memulihkan layar setelah reload tanpa menerima perubahan dari klien.
- Issue memakai `Idempotency-Key`. Attempt menyimpan hash payload; request, baris kebutuhan, status kelompok PBF, PO, dan snapshot baris PO ditautkan sebelum email dicoba.
- `marketplace_purchase_requests` mengelompokkan kebutuhan. `marketplace_purchase_request_requirements` menjadi identitas stabil untuk PR-05. `marketplace_purchase_request_groups` menyimpan hasil satu PBF dan ID SP. Baris PO menyimpan FK kebutuhan, versi penawaran, jumlah kemasan, label kemasan, isi kemasan, dan harga per kemasan.
- `marketplace_purchase_issue_attempts` merekam replay dan konfirmasi lanjutan. `marketplace_purchase_email_attempts` mencatat setiap kirim ulang dengan kunci, hash, status, waktu, kode hasil, dan lease 60 detik. Lease yang habis saat attempt masih berjalan diubah menjadi `DELIVERY_UNKNOWN`, lalu retry ditolak agar email tidak berpotensi terkirim dua kali.
- Jumlah diterima bernilai nol pada PR-04. Jumlah belum dipesan adalah kebutuhan dikurangi kuantitas dari PO yang terbit; sisa menunggu sama dengan jumlah dipesan sampai PR-05 menghubungkan faktur.

## Kandidat desain

### A. Memakai jalur PO manual tanpa batas khusus

Memanggil `createPurchaseOrder` untuk tiap PBF, lalu menyimpan relasi marketplace dan mencoba email seperti jalur lama. Perubahan kecil, tetapi replay PO yang berstatus `ISSUED` bisa kembali mengirim email dan penyimpanan PO/kelompok terpisah membuka celah duplikasi.

### B. Membuat nomor SP dan baris PO di MarketplaceService

Marketplace membuat PO langsung, sehingga mudah menyimpan snapshot dan status kelompok sekaligus. Ini menggandakan nomor SP, validasi SIPA, validasi obat, dan aturan email yang sudah dimiliki Procurement.

### C. Orkestrasi marketplace dengan satu batas khusus pada layanan Procurement

Marketplace menyimpan token, kebutuhan, alokasi, dan idempotency attempt. `PurchaseOrdersService` menambah operasi internal khusus marketplace yang memakai generator nomor SP dan validasi yang sama, menyimpan PO, baris snapshot, serta tautan kelompok dalam satu transaksi, dan tidak mengirim email otomatis. Layanan yang sama mengirim email marketplace melalui attempt tersimpan. Pemanggil PO manual tetap memakai alur yang ada.

## Keputusan

Pilih C. Pemisahan ini menjaga satu pemilik nomor dan validasi SP, sambil memberi marketplace state yang dibutuhkan untuk mencegah PO/email ganda. Pemanggilan email selalu berada setelah transaksi PO commit. Replay penerbitan membaca hasil yang tersimpan dan tidak memanggil SMTP. Kirim ulang hanya membuka attempt baru setelah kegagalan pasti; hasil tidak diketahui dan pengiriman yang masih berjalan memblokir kirim kedua.

Pemeriksaan penawaran issue mengulang validasi per kelompok dari versi immutable terkini. Kelompok yang berubah berstatus `REVIEW_REQUIRED`, sedangkan kelompok lain tetap terbit. Review lanjutan menghitung sisa kebutuhan, mengecualikan PBF yang sudah mempunyai SP, dan menggunakan token serta kunci penerbitan baru.

## Urutan transaksi

1. Review membaca versi penawaran, pemetaan aktif, katalog, pemasok, dan kebutuhan dalam satu snapshot. Hanya alokasi lengkap yang dapat diteruskan pada review awal. Snapshot server disimpan sebelum token dikirim.
2. Issue mengunci kunci idempotensi, memeriksa replay sebelum status token, lalu mengunci token dan request. Kunci yang sama dengan isi berbeda mendapat 409; token terkonfirmasi dengan kunci lain mendapat 409.
3. Issue menyimpan atau memakai ulang satu request dan baris kebutuhannya. Setiap kelompok pemasok memiliki satu row unik dan maksimal satu `purchaseOrderId`.
4. Setiap kelompok divalidasi ulang. Kelompok valid membuat PO dan metadata barisnya dalam transaksi Procurement. Kelompok usang tersimpan sebagai `REVIEW_REQUIRED`; error teknis sebelum PO menjadi `ISSUE_FAILED`.
5. Setelah PO tersimpan, tulis attempt email `IN_PROGRESS` dengan lease 60 detik sebelum SMTP. Respons SMTP yang diterima menjadi `SENT`; penolakan eksplisit menjadi `FAILED`; timeout, error tanpa bukti penolakan, atau lease yang habis menjadi `DELIVERY_UNKNOWN`. Replay tidak mengirim email. `FAILED` dapat dikirim ulang menggunakan kunci baru; `DELIVERY_UNKNOWN` tidak boleh dikirim ulang otomatis.
6. Detail/list request menghitung ringkasan dari kebutuhan dan PO tersimpan, bukan dari state browser. Email dan progres barang memiliki field terpisah.

## Antarmuka

Marketplace PBF mendapat layar Review draf SP setelah validasi lengkap. Token review dibawa di URL agar bisa dibuka ulang setelah reload, termasuk review lanjutan yang terikat ke kebutuhan sebelumnya. Konfirmasi menampilkan nomor SP dan hasil email per PBF serta mempertahankan halaman sampai respons terminal. Bagian `Pesanan terbaru` mengelompokkan SP di bawah satu kebutuhan dan membedakan belum terbit, email gagal, terkirim, serta kuantitas menunggu penerimaan. Rincian kemasan dan harga ditumpuk pada layar di bawah 1024 piksel agar subtotal tidak tersembunyi di balik geser horizontal. UI menggunakan pola visual halaman Marketplace/Defekta saat ini dan label tindakan spesifik.

## Verifikasi PR-04

- Jalur lama buat SP manual tetap lulus.
- Review 60/40 menghitung Rp1.200.000 + Rp840.000 = Rp2.040.000.
- Dua SP unik dapat dibuka lagi; stok tetap nol; replay issue tidak mengulang email.
- Kasir dan SIPA tidak aktif tidak dapat menerbitkan.
- Perubahan versi B mempertahankan A, menandai B untuk review, dan review lanjutan Rp22.000 × 40 = Rp880.000.
- SMTP sukses, penolakan pasti, retry satu SP, replay retry, dan hasil tidak diketahui mengikuti status terpisah.
- TypeScript, E2E dan coverage, build, Impeccable detector, serta UI Chromium headless diperiksa. Pengujian hanya memakai DB uji dan SMTP sintetis.
- Migrasi PR-04 diterapkan pada database sementara dengan skema PR-03, lalu skema Drizzle PR-04 direkonsiliasi pada database yang sama.

## Batas bukti

PR-04 tidak mengirim email ke PBF sungguhan, tidak menerima faktur, tidak mengubah stok, dan tidak mengklaim anggaran performa sebelum pengukuran dibanding baseline yang setara.
