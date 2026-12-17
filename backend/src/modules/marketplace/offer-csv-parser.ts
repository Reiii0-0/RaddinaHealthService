import {
  MARKETPLACE_CSV_HEADERS,
  type MarketplaceCsvHeader,
  type MarketplaceOfferImportRowDto,
  type MarketplaceOfferImportValidationStatus,
} from '@shared/api-contracts';

export const MAX_OFFER_CSV_BYTES = 1_048_576;
export const MAX_OFFER_CSV_ROWS = 2_000;

export interface OfferCsvFileIssue {
  code: string;
  sourceLine: number | null;
  column: string | null;
  message: string;
}

export class OfferCsvFileError extends Error {
  constructor(readonly issues: OfferCsvFileIssue[]) {
    super(issues[0]?.message ?? 'CSV tidak dapat diproses. Periksa file dan unggah ulang.');
    this.name = 'OfferCsvFileError';
  }
}

interface CsvRecord {
  sourceLine: number;
  cells: string[];
}

interface ParsedOfferRow {
  sourceLine: number;
  status: MarketplaceOfferImportValidationStatus;
  rawCells: Record<MarketplaceCsvHeader, string | null>;
  values: MarketplaceOfferImportRowDto['values'];
  issues: MarketplaceOfferImportRowDto['issues'];
}

export interface ParsedOfferCsv {
  rows: ParsedOfferRow[];
  summary: {
    totalRows: number;
    validUnmappedRows: number;
    invalidRows: number;
  };
}

export function parseOfferCsv(buffer: Buffer): ParsedOfferCsv {
  if (buffer.byteLength > MAX_OFFER_CSV_BYTES) {
    throw new OfferCsvFileError([{
      code: 'FILE_TOO_LARGE',
      sourceLine: null,
      column: null,
      message: 'File CSV melebihi 1 MiB (1.048.576 byte). Pilih file yang lebih kecil lalu unggah ulang.',
    }]);
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new OfferCsvFileError([{
      code: 'INVALID_UTF8',
      sourceLine: null,
      column: null,
      message: 'File CSV bukan UTF-8 yang valid. Simpan ulang sebagai UTF-8 lalu unggah ulang.',
    }]);
  }

  if (text.startsWith('\uFEFF')) text = text.slice(1);

  let records: CsvRecord[];
  try {
    records = readCsvRecords(text);
  } catch (error) {
    if (!(error instanceof CsvSyntaxError)) throw error;
    throw new OfferCsvFileError([{
      code: 'MALFORMED_CSV',
      sourceLine: error.sourceLine,
      column: null,
      message: `Struktur petik CSV rusak pada baris ${error.sourceLine}. Perbaiki tanda petik lalu unggah ulang.`,
    }]);
  }

  if (records.length === 0) {
    throw new OfferCsvFileError([{
      code: 'NO_HEADER',
      sourceLine: null,
      column: null,
      message: 'File CSV kosong dan tidak memiliki header. Gunakan template penawaran PBF lalu unggah ulang.',
    }]);
  }

  const headerIssues = validateHeaders(records[0]);
  if (headerIssues.length > 0) throw new OfferCsvFileError(headerIssues);

  const dataRecords = records.slice(1).filter((record) => !isBlankRecord(record));
  if (dataRecords.length === 0) {
    throw new OfferCsvFileError([{
      code: 'NO_DATA_ROWS',
      sourceLine: null,
      column: null,
      message: 'CSV tidak berisi baris penawaran setelah header. Tambahkan setidaknya satu baris produk lalu unggah ulang.',
    }]);
  }
  if (dataRecords.length > MAX_OFFER_CSV_ROWS) {
    throw new OfferCsvFileError([{
      code: 'ROW_LIMIT',
      sourceLine: null,
      column: null,
      message: `CSV berisi ${dataRecords.length} baris data, melebihi batas 2.000. Pecah penawaran menjadi beberapa file lalu unggah ulang.`,
    }]);
  }

  const headerOrder = records[0].cells as MarketplaceCsvHeader[];
  const rows = dataRecords.map((record) => validateOfferRow(record, headerOrder));
  const skuRows = new Map<string, ParsedOfferRow[]>();
  for (const row of rows) {
    const sku = row.rawCells.supplier_sku?.trim();
    if (!sku || !isValidText(sku, 64)) continue;
    const occurrences = skuRows.get(sku) ?? [];
    occurrences.push(row);
    skuRows.set(sku, occurrences);
  }

  for (const [sku, duplicates] of skuRows) {
    if (duplicates.length < 2) continue;
    for (const row of duplicates) {
      row.issues.push({
        code: 'DUPLICATE_SUPPLIER_SKU',
        sourceLine: row.sourceLine,
        column: 'supplier_sku',
        message: `SKU PBF ${sku} berulang pada file ini di baris ${duplicates.map((item) => item.sourceLine).join(', ')}. Sisakan satu baris untuk SKU tersebut lalu unggah ulang.`,
      });
      row.status = 'INVALID';
      row.values = null;
    }
  }

  const validUnmappedRows = rows.filter((row) => row.status === 'VALID_UNMAPPED').length;
  return {
    rows,
    summary: {
      totalRows: rows.length,
      validUnmappedRows,
      invalidRows: rows.length - validUnmappedRows,
    },
  };
}

function validateHeaders(record: CsvRecord): OfferCsvFileIssue[] {
  const headers = record.cells;
  const counts = new Map<string, number>();
  for (const header of headers) counts.set(header, (counts.get(header) ?? 0) + 1);

  const issues: OfferCsvFileIssue[] = [];
  for (const header of MARKETPLACE_CSV_HEADERS) {
    const count = counts.get(header) ?? 0;
    if (count === 0) {
      issues.push({
        code: 'MISSING_HEADER',
        sourceLine: record.sourceLine,
        column: header,
        message: `Kolom ${header} belum ada pada baris header. Tambahkan nama kolom persis seperti template lalu unggah ulang.`,
      });
    } else if (count > 1) {
      issues.push({
        code: 'DUPLICATE_HEADER',
        sourceLine: record.sourceLine,
        column: header,
        message: `Kolom ${header} muncul ${count} kali pada baris header. Hapus kolom duplikat lalu unggah ulang.`,
      });
    }
  }
  for (const header of headers) {
    if ((MARKETPLACE_CSV_HEADERS as readonly string[]).includes(header)) continue;
    issues.push({
      code: 'UNKNOWN_HEADER',
      sourceLine: record.sourceLine,
      column: header || null,
      message: `Kolom ${header || '(kosong)'} tidak dikenal pada baris header. Gunakan sepuluh nama kolom dari template lalu unggah ulang.`,
    });
  }
  return issues;
}

function validateOfferRow(record: CsvRecord, headerOrder: MarketplaceCsvHeader[]): ParsedOfferRow {
  const rawCells = Object.fromEntries(
    headerOrder.map((header, index) => [
      header,
      toPersistableCell(record.cells[index] ?? null),
    ]),
  ) as Record<MarketplaceCsvHeader, string | null>;
  const issues: MarketplaceOfferImportRowDto['issues'] = [];
  const issue = (code: string, column: MarketplaceCsvHeader | null, message: string) => {
    issues.push({ code, sourceLine: record.sourceLine, column, message });
  };

  if (record.cells.length !== MARKETPLACE_CSV_HEADERS.length) {
    issue(
      'COLUMN_COUNT_MISMATCH',
      null,
      `Baris ${record.sourceLine} memiliki ${record.cells.length} sel, sedangkan header memiliki ${MARKETPLACE_CSV_HEADERS.length}. Samakan jumlah sel dengan header lalu unggah ulang.`,
    );
  }

  for (const [index, header] of headerOrder.entries()) {
    const cell = record.cells[index];
    if (cell?.includes('\u0000')) {
      issue(
        'INVALID_TEXT',
        header,
        `Kolom ${header} pada baris ${record.sourceLine} berisi karakter NUL yang tidak dapat disimpan. Hapus karakter kontrol itu lalu unggah ulang.`,
      );
    } else if (cell !== undefined && /[\u0001-\u001F\u007F]/u.test(cell)) {
      issue(
        'INVALID_TEXT',
        header,
        `Kolom ${header} pada baris ${record.sourceLine} berisi karakter kontrol. Hapus baris baru atau karakter kontrol lalu unggah ulang.`,
      );
    }
  }

  const supplierSku = readText(record, headerOrder, 'supplier_sku', 64, issue);
  const productName = readText(record, headerOrder, 'product_name', 255, issue);
  const packageLabel = readText(record, headerOrder, 'package_label', 32, issue);
  const unitsPerPack = readInteger(record, headerOrder, 'units_per_pack', true, issue);
  const pricePerPack = readInteger(record, headerOrder, 'price_per_pack', true, issue);
  const minOrderPacks = readInteger(record, headerOrder, 'min_order_packs', true, issue);
  const availablePacks = readInteger(record, headerOrder, 'available_packs', false, issue);
  const observedAt = readTimestamp(record, headerOrder, 'observed_at', issue);
  const validUntil = readTimestamp(record, headerOrder, 'valid_until', issue);
  const estimatedDeliveryDays = readInteger(record, headerOrder, 'estimated_delivery_days', false, issue);

  if (observedAt && validUntil && Date.parse(validUntil) <= Date.parse(observedAt)) {
    issue(
      'INVALID_DATE_RANGE',
      'valid_until',
      `Waktu valid_until pada baris ${record.sourceLine} tidak lebih akhir dari observed_at. Perbarui masa berlaku agar melewati waktu observasi lalu unggah ulang.`,
    );
  }

  const valid = issues.length === 0;
  return {
    sourceLine: record.sourceLine,
    status: valid ? 'VALID_UNMAPPED' : 'INVALID',
    rawCells,
    values: valid
      ? {
          supplierSku: supplierSku!,
          productName: productName!,
          packageLabel: packageLabel!,
          unitsPerPack: unitsPerPack!,
          pricePerPack: pricePerPack!,
          minOrderPacks: minOrderPacks!,
          availablePacks,
          observedAt: observedAt!,
          validUntil: validUntil!,
          estimatedDeliveryDays,
        }
      : null,
    issues,
  };
}

type RowIssue = (
  code: string,
  column: MarketplaceCsvHeader | null,
  message: string,
) => void;

function readText(
  record: CsvRecord,
  headerOrder: MarketplaceCsvHeader[],
  column: MarketplaceCsvHeader,
  maxLength: number,
  issue: RowIssue,
): string | null {
  const value = record.cells[headerOrder.indexOf(column)];
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    issue(
      'REQUIRED_VALUE',
      column,
      `Kolom ${column} kosong pada baris ${record.sourceLine}. Isi nilai tersebut lalu unggah ulang.`,
    );
    return null;
  }
  if (!isValidText(trimmed, maxLength)) {
    issue(
      'INVALID_TEXT',
      column,
      `Kolom ${column} pada baris ${record.sourceLine} melebihi ${maxLength} karakter atau berisi karakter kontrol. Perbaiki teks lalu unggah ulang.`,
    );
    return null;
  }
  return trimmed;
}

function readInteger(
  record: CsvRecord,
  headerOrder: MarketplaceCsvHeader[],
  column: MarketplaceCsvHeader,
  required: boolean,
  issue: RowIssue,
): number | null {
  const value = record.cells[headerOrder.indexOf(column)]?.trim() ?? '';
  if (!value) {
    if (required) {
      issue(
        'REQUIRED_VALUE',
        column,
        `Kolom ${column} kosong pada baris ${record.sourceLine}. Isi bilangan bulat yang diminta lalu unggah ulang.`,
      );
    }
    return null;
  }
  if (!/^\d+$/u.test(value)) {
    issue(
      'INVALID_INTEGER',
      column,
      `Kolom ${column} pada baris ${record.sourceLine} berisi “${value}”, bukan bilangan bulat digit tanpa pemisah. Perbaiki angka lalu unggah ulang.`,
    );
    return null;
  }
  const number = Number(value);
  const positive = ['units_per_pack', 'price_per_pack', 'min_order_packs'].includes(column);
  if (!Number.isSafeInteger(number) || number > 2_147_483_647 || (positive && number < 1)) {
    const range = positive ? '1 sampai 2.147.483.647' : '0 sampai 2.147.483.647';
    issue(
      'INVALID_INTEGER',
      column,
      `Kolom ${column} pada baris ${record.sourceLine} bernilai ${value}, di luar rentang ${range}. Sesuaikan angka lalu unggah ulang.`,
    );
    return null;
  }
  return number;
}

function readTimestamp(
  record: CsvRecord,
  headerOrder: MarketplaceCsvHeader[],
  column: 'observed_at' | 'valid_until',
  issue: RowIssue,
): string | null {
  const value = record.cells[headerOrder.indexOf(column)]?.trim() ?? '';
  if (!value) {
    issue(
      'REQUIRED_VALUE',
      column,
      `Kolom ${column} kosong pada baris ${record.sourceLine}. Isi waktu ISO 8601 dengan zona eksplisit lalu unggah ulang.`,
    );
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/u.exec(value);
  if (!match) {
    issue(
      'INVALID_TIMESTAMP',
      column,
      `Kolom ${column} pada baris ${record.sourceLine} tidak memakai waktu ISO 8601 dengan detik dan zona eksplisit. Gunakan contoh 2026-12-16T10:00:00+07:00 lalu unggah ulang.`,
    );
    return null;
  }
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, zone, , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const lastDay = daysInMonth(year, month);
  const offsetHour = Number(offsetHourText ?? 0);
  const offsetMinute = Number(offsetMinuteText ?? 0);
  const offsetInvalid = zone !== 'Z' && (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0));
  if (
    !lastDay || day < 1 || day > lastDay || hour > 23 || minute > 59 || second > 59 || offsetInvalid
  ) {
    issue(
      'INVALID_TIMESTAMP',
      column,
      `Kolom ${column} pada baris ${record.sourceLine} berisi tanggal, waktu, atau zona yang tidak valid. Periksa tanggal dan zona UTC lalu unggah ulang.`,
    );
    return null;
  }
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) {
    issue(
      'INVALID_TIMESTAMP',
      column,
      `Kolom ${column} pada baris ${record.sourceLine} tidak dapat dibaca sebagai waktu. Perbaiki waktu ISO 8601 lalu unggah ulang.`,
    );
    return null;
  }
  return new Date(milliseconds).toISOString();
}

function daysInMonth(year: number, month: number): number | null {
  if (month < 1 || month > 12) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function isValidText(value: string, maxLength: number): boolean {
  return Array.from(value).length <= maxLength && !/[\u0000-\u001F\u007F]/u.test(value);
}

function isBlankRecord(record: CsvRecord): boolean {
  return record.cells.every((cell) => cell.trim() === '');
}

function toPersistableCell(value: string | null): string | null {
  return value?.replace(/\u0000/gu, '\\u0000') ?? null;
}

class CsvSyntaxError extends Error {
  constructor(readonly sourceLine: number) {
    super('Malformed CSV record.');
  }
}

function readCsvRecords(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let afterQuote = false;
  let fieldStarted = false;
  let pendingRecord = false;
  let physicalLine = 1;
  let sourceLine = 1;

  const finishField = () => {
    cells.push(field);
    field = '';
    inQuotes = false;
    afterQuote = false;
    fieldStarted = false;
  };
  const finishRecord = () => {
    finishField();
    records.push({ sourceLine, cells });
    cells = [];
    pendingRecord = false;
    physicalLine += 1;
    sourceLine = physicalLine;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    const isNewline = char === '\n' || char === '\r';
    const crlf = char === '\r' && next === '\n';
    if (char === '\r' && !crlf) throw new CsvSyntaxError(physicalLine);

    if (inQuotes) {
      if (char === '"') {
        if (next === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else if (isNewline) {
        field += crlf ? '\r\n' : '\n';
        physicalLine += 1;
        if (crlf) index += 1;
      } else {
        field += char;
      }
      pendingRecord = true;
      continue;
    }

    if (afterQuote) {
      if (char === ',') {
        finishField();
        pendingRecord = true;
      } else if (isNewline) {
        finishRecord();
        if (crlf) index += 1;
      } else {
        throw new CsvSyntaxError(physicalLine);
      }
      continue;
    }

    if (char === '"') {
      if (fieldStarted || field.length > 0) throw new CsvSyntaxError(physicalLine);
      inQuotes = true;
      fieldStarted = true;
      pendingRecord = true;
    } else if (char === ',') {
      finishField();
      pendingRecord = true;
    } else if (isNewline) {
      finishRecord();
      if (crlf) index += 1;
    } else {
      field += char;
      fieldStarted = true;
      pendingRecord = true;
    }
  }

  if (inQuotes) throw new CsvSyntaxError(physicalLine);
  if (pendingRecord || cells.length > 0 || field.length > 0 || afterQuote) {
    finishField();
    records.push({ sourceLine, cells });
  }
  return records;
}
