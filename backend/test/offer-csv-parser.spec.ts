import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseOfferCsv, OfferCsvFileError } from '../src/modules/marketplace/offer-csv-parser';

const fixtures = join(__dirname, 'fixtures', 'marketplace-pbf');

describe('parseOfferCsv', () => {
  it('parses the mixed fixture and preserves zero, optional blanks, and physical line numbers', () => {
    const parsed = parseOfferCsv(readFileSync(join(fixtures, 'campuran-gagal-baris.csv')));

    expect(parsed.summary).toEqual({ totalRows: 3, validUnmappedRows: 2, invalidRows: 1 });
    expect(parsed.rows.map((row) => row.sourceLine)).toEqual([2, 3, 4]);
    expect(parsed.rows[0].status).toBe('VALID_UNMAPPED');
    expect(parsed.rows[0].values?.productName).toBe('Obat A Uji, tablet');
    expect(parsed.rows[1].status).toBe('INVALID');
    expect(parsed.rows[1].rawCells.available_packs).toBe('0');
    expect(parsed.rows[1].rawCells.price_per_pack).toBe('');
    expect(parsed.rows[2].values?.availablePacks).toBeNull();
    expect(parsed.rows[2].values?.estimatedDeliveryDays).toBeNull();
  });

  it('accepts a BOM, reordered headers, CRLF, quoted commas, and escaped quotes', () => {
    const csv = [
      'product_name,supplier_sku,package_label,units_per_pack,price_per_pack,min_order_packs,available_packs,observed_at,valid_until,estimated_delivery_days',
      '"Obat, \"\"Contoh\"\"",SKU-1,kotak,100,25000,1,0,2026-12-16T10:00:00+07:00,2026-12-18T23:59:59+07:00,0',
    ].join('\r\n');
    const parsed = parseOfferCsv(Buffer.from(`\uFEFF${csv}`, 'utf8'));

    expect(parsed.rows[0].status).toBe('VALID_UNMAPPED');
    expect(parsed.rows[0].values?.productName).toBe('Obat, "Contoh"');
    expect(parsed.rows[0].values?.availablePacks).toBe(0);
    expect(parsed.rows[0].values?.estimatedDeliveryDays).toBe(0);
  });

  it('marks every occurrence of a repeated PBF SKU invalid', () => {
    const csv = [
      'supplier_sku,product_name,package_label,units_per_pack,price_per_pack,min_order_packs,available_packs,observed_at,valid_until,estimated_delivery_days',
      'DUP-1,Produk Satu,kotak,100,20000,1,,2026-12-16T10:00:00+07:00,2026-12-18T23:59:59+07:00,',
      'DUP-1,Produk Dua,kotak,100,21000,1,,2026-12-16T10:00:00+07:00,2026-12-18T23:59:59+07:00,',
    ].join('\n');
    const parsed = parseOfferCsv(Buffer.from(csv));

    expect(parsed.rows.map((row) => row.status)).toEqual(['INVALID', 'INVALID']);
    expect(parsed.rows.map((row) => row.issues.map((issue) => issue.code))).toEqual([
      ['DUPLICATE_SUPPLIER_SKU'],
      ['DUPLICATE_SUPPLIER_SKU'],
    ]);
  });

  it('rejects a bad header and malformed quoted field as file-level errors', () => {
    expect(() => parseOfferCsv(readFileSync(join(fixtures, 'gagal-header.csv')))).toThrow(OfferCsvFileError);
    try {
      parseOfferCsv(readFileSync(join(fixtures, 'gagal-header.csv')));
    } catch (error) {
      expect((error as OfferCsvFileError).issues.map((issue) => issue.code)).toEqual([
        'MISSING_HEADER',
        'UNKNOWN_HEADER',
      ]);
    }

    expect(() => parseOfferCsv(Buffer.from('supplier_sku,product_name\n"unfinished'))).toThrow(OfferCsvFileError);
  });

  it('reports duplicate headers as file errors and numeric or time issues on their rows', () => {
    const duplicateHeader = 'supplier_sku,supplier_sku,package_label,units_per_pack,price_per_pack,min_order_packs,available_packs,observed_at,valid_until,estimated_delivery_days';
    expect(() => parseOfferCsv(Buffer.from(duplicateHeader))).toThrow(OfferCsvFileError);
    try {
      parseOfferCsv(Buffer.from(duplicateHeader));
    } catch (error) {
      expect((error as OfferCsvFileError).issues.map((issue) => issue.code)).toEqual([
        'DUPLICATE_HEADER',
        'MISSING_HEADER',
      ]);
    }

    const csv = [
      'supplier_sku,product_name,package_label,units_per_pack,price_per_pack,min_order_packs,available_packs,observed_at,valid_until,estimated_delivery_days',
      'SKU-1,Produk,kotak,100,20.000,1,,2026-12-16T10:00:00+07:00,2026-12-16T09:00:00+07:00,',
    ].join('\n');
    const row = parseOfferCsv(Buffer.from(csv)).rows[0];
    expect(row.status).toBe('INVALID');
    expect(row.issues.map((issue) => issue.code)).toEqual(['INVALID_INTEGER', 'INVALID_DATE_RANGE']);
  });

  it('rejects UTF-8 errors, no data rows, and data beyond the row limit', () => {
    expect(() => parseOfferCsv(Buffer.from([0xc3, 0x28]))).toThrow(OfferCsvFileError);
    expect(() => parseOfferCsv(readFileSync(join(fixtures, 'template-penawaran-pbf.csv')))).toThrow(OfferCsvFileError);

    const header = 'supplier_sku,product_name,package_label,units_per_pack,price_per_pack,min_order_packs,available_packs,observed_at,valid_until,estimated_delivery_days';
    const row = 'SKU,Produk,kotak,1,1,1,,2026-12-16T10:00:00+07:00,2026-12-18T23:59:59+07:00,';
    const tooMany = `${header}\n${Array.from({ length: 2_001 }, () => row).join('\n')}`;
    expect(() => parseOfferCsv(Buffer.from(tooMany))).toThrow(OfferCsvFileError);
  });
});
