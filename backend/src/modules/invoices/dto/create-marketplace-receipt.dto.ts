import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  CreateMarketplaceReceiptItemInputDto,
  CreateMarketplaceReceiptRequestDto,
} from '@shared/api-contracts';

export class CreateMarketplaceReceiptItemDto implements CreateMarketplaceReceiptItemInputDto {
  @IsUUID('all', {
    message: 'ID baris SP tidak berbentuk UUID. Muat ulang konteks SP dan pilih obat dari daftar pesanan.',
  })
  purchaseOrderItemId!: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString({ message: 'Nomor batch harus berupa teks. Isi kode yang tercetak pada kemasan.' })
  @IsNotEmpty({ message: 'Nomor batch kosong. Isi kode yang tercetak pada kemasan.' })
  @MaxLength(100, { message: 'Nomor batch melebihi 100 karakter. Periksa kembali kode pada kemasan.' })
  batchNumber!: string;

  @IsDateString(
    { strict: true },
    { message: 'Tanggal ED bukan tanggal ISO YYYY-MM-DD. Periksa label kemasan lalu isi tanggal yang benar.' },
  )
  expiryDate!: string;

  @Type(() => Number)
  @IsInt({ message: 'Jumlah faktur harus berupa bilangan bulat. Isi jumlah kemasan yang benar.' })
  @Min(1, { message: 'Jumlah faktur kurang dari 1 kemasan. Isi jumlah barang yang benar.' })
  @Max(1_000_000, { message: 'Jumlah melebihi 1.000.000 kemasan. Pisahkan barang ke faktur lain.' })
  qtyInUom!: number;

  @Type(() => Number)
  @Transform(({ value, obj }) => {
    const rawPrice = (obj as Record<string, unknown>).purchasePricePerUom;
    return rawPrice === null || typeof rawPrice === 'boolean' ||
      (typeof rawPrice === 'string' && rawPrice.trim() === '') ||
      (typeof rawPrice !== 'number' && typeof rawPrice !== 'string')
      ? Number.NaN
      : value;
  })
  @IsInt({ message: 'Harga aktual kosong atau bukan Rupiah bulat (minimal Rp0). Isi harga yang tercetak pada faktur PBF.' })
  @Min(0, { message: 'Harga aktual di bawah Rp0. Periksa angka pada faktur PBF.' })
  @Max(2_147_483_647, { message: 'Harga melebihi Rp2.147.483.647 per kemasan. Periksa faktur PBF.' })
  purchasePricePerUom!: number;
}

export class CreateMarketplaceReceiptDto implements CreateMarketplaceReceiptRequestDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString({ message: 'Nomor faktur harus berupa teks. Isi nomor pada dokumen PBF.' })
  @IsNotEmpty({ message: 'Nomor faktur kosong. Isi nomor pada dokumen PBF.' })
  @MaxLength(100, { message: 'Nomor faktur melebihi 100 karakter. Periksa nomor pada dokumen PBF.' })
  invoiceNumber!: string;

  @IsDateString(
    { strict: true },
    { message: 'Tanggal faktur bukan tanggal ISO YYYY-MM-DD. Periksa tanggal pada dokumen PBF.' },
  )
  invoiceDate!: string;

  @IsDateString(
    { strict: true },
    { message: 'Tanggal jatuh tempo bukan tanggal ISO YYYY-MM-DD. Periksa tanggal pada dokumen PBF.' },
  )
  dueDate!: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString({ message: 'Catatan harus berupa teks. Hapus isi yang bukan teks atau kosongkan kolom.' })
  @MaxLength(1000, { message: 'Catatan melebihi 1.000 karakter. Ringkas isi sebelum menyimpan.' })
  notes?: string;

  @IsArray({ message: 'Rincian faktur harus berupa daftar barang. Tambahkan minimal satu baris faktur.' })
  @ArrayMinSize(1, { message: 'Faktur belum memiliki barang. Tambahkan minimal satu baris dari SP.' })
  @ArrayMaxSize(200, { message: 'Faktur berisi lebih dari 200 baris batch. Pisahkan penerimaan ke faktur lain.' })
  @ValidateNested({ each: true })
  @Type(() => CreateMarketplaceReceiptItemDto)
  items!: CreateMarketplaceReceiptItemDto[];
}
