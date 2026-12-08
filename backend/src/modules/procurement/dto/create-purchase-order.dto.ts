import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreatePurchaseOrderRequestDto } from '@shared/api-contracts';

export class PurchaseOrderItemInputDto {
  @IsNotEmpty({
    message:
      'Validasi item Surat Pesanan gagal. Kolom medicineId wajib diisi. Silakan pilih obat dari daftar Defekta atau katalog.',
  })
  @IsUUID('4', {
    message:
      'Validasi identifier obat gagal. Kolom medicineId harus berupa UUID v4 yang valid. Silakan periksa kembali referensi obat.',
  })
  medicineId!: string;

  @IsInt({
    message:
      'Validasi kuantitas pesanan gagal. Kuantitas pesan (orderedBaseQty) harus berupa bilangan bulat satuan dasar. Silakan masukkan angka utuh tanpa desimal.',
  })
  @Min(1, {
    message:
      'Validasi kuantitas minimum pesanan gagal. Kuantitas pesanan minimal berjumlah 1 satuan dasar. Silakan masukkan kuantitas pemesanan 1 atau lebih.',
  })
  @Max(1000000, { message: 'Jumlah pesanan melebihi 1.000.000 satuan. Pisahkan surat pesanan.' })
  orderedBaseQty!: number;

  @IsOptional()
  @IsString({
    message:
      'Validasi estimasi harga gagal. Kolom estimatedUnitCost harus berupa string desimal biaya per satuan dasar. Silakan periksa format biaya.',
  })
  @Matches(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,4})?$/, { message: 'Estimasi biaya tidak sah. Gunakan angka nonnegatif maksimal 10 digit utuh dan 4 desimal, misalnya 2500.0000.' })
  estimatedUnitCost?: string;
}

export class CreatePurchaseOrderDto implements CreatePurchaseOrderRequestDto {
  @IsOptional()
  @IsString({
    message:
      'Validasi kunci idempotensi gagal. Kolom idempotencyKey harus berupa teks pengenal percobaan. Silakan ulangi penerbitan pesanan.',
  })
  @MaxLength(256, {
    message:
      'Validasi kunci idempotensi gagal. Panjang idempotencyKey tidak boleh melebihi 256 karakter. Silakan gunakan kunci percobaan yang lebih singkat.',
  })
  idempotencyKey?: string;

  @IsNotEmpty({
    message:
      'Validasi pemasok Surat Pesanan gagal. Kolom supplierId wajib diisi. Silakan pilih Pedagang Besar Farmasi (PBF) yang sah.',
  })
  @IsUUID('4', {
    message:
      'Validasi identifier pemasok gagal. Kolom supplierId harus berupa format UUID v4. Silakan pilih pemasok terdaftar dari data master PBF.',
  })
  supplierId!: string;

  @IsOptional()
  @IsString({
    message:
      'Validasi catatan pesanan gagal. Kolom notes harus berupa teks catatan operasional. Silakan periksa teks yang dimasukkan.',
  })
  @MaxLength(1000)
  notes?: string;

  @IsArray({
    message:
      'Validasi daftar pesanan gagal. Kolom items harus berupa deretan item obat yang dipesan. Silakan sertakan minimal satu sediaan farmasi.',
  })
  @ArrayMinSize(1, {
    message:
      'Validasi isi Surat Pesanan gagal. Surat Pesanan minimal harus memuat 1 item obat yang dipesan ke PBF. Silakan tambahkan obat ke dalam daftar pesanan.',
  })
  @ArrayMaxSize(200, { message: 'SP memuat lebih dari 200 item. Pisahkan surat pesanan.' })
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderItemInputDto)
  items!: PurchaseOrderItemInputDto[];
}
