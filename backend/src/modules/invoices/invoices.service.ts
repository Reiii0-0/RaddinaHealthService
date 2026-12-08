import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import * as fs from 'fs';
import { extname, join, resolve, sep } from 'path';
import { PaymentStatus } from '@shared/api-contracts';
import { JwtUserPayload } from '../../common/decorators/current-user.decorator';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import {
  medicineBatches,
  medicines,
  medicineUomConversions,
  pbfInvoiceItems,
  pbfInvoices,
  stockCards,
  suppliers,
  users,
} from '../../db/schema';
import { CreateInvoiceDto } from './dto/create-invoice.dto';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PbfInvoiceItemDetailDto {
  id: string;
  invoiceId: string;
  medicineId: string;
  medicineName: string;
  medicineSku: string;
  baseUnit: string;
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  uomUnitName: string;
  qtyInUom: number;
  multiplierToBase: number;
  receivedBaseQty: number;
  purchasePricePerUom: number;
  costPricePerBaseUnit: string;
  lineTotal: number;
}

export interface PbfInvoiceDetailDto {
  id: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  supplierCode: string;
  receivedByUserId: string;
  receivedByFullName: string;
  invoiceDate: string;
  dueDate: string;
  totalAmount: number;
  scanFilePath: string | null;
  paymentStatus: PaymentStatus;
  notes: string | null;
  createdAt: string;
  items: PbfInvoiceItemDetailDto[];
}

export interface ListInvoicesQuery {
  supplierId?: string;
  paymentStatus?: string;
}

@Injectable()
export class InvoicesService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  async findAll(query?: ListInvoicesQuery): Promise<PbfInvoiceDetailDto[]> {
    const conditions: any[] = [];

    if (query?.supplierId && query.supplierId.trim().length > 0) {
      const supId = query.supplierId.trim();
      if (!UUID_REGEX.test(supId)) {
        return [];
      }
      conditions.push(eq(pbfInvoices.supplierId, supId));
    }

    if (
      query?.paymentStatus &&
      ['UNPAID', 'PAID'].includes(query.paymentStatus.trim().toUpperCase())
    ) {
      conditions.push(
        eq(
          pbfInvoices.paymentStatus,
          query.paymentStatus.trim().toUpperCase() as PaymentStatus,
        ),
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const invoiceRows = await this.db
      .select({
        invoice: pbfInvoices,
        supplierName: suppliers.name,
        supplierCode: suppliers.code,
        receivedByFullName: users.fullName,
      })
      .from(pbfInvoices)
      .innerJoin(suppliers, eq(pbfInvoices.supplierId, suppliers.id))
      .innerJoin(users, eq(pbfInvoices.receivedByUserId, users.id))
      .where(whereClause)
      .orderBy(desc(pbfInvoices.invoiceDate), desc(pbfInvoices.createdAt));

    if (invoiceRows.length === 0) {
      return [];
    }

    const invoiceIds = invoiceRows.map((r) => r.invoice.id);

    const itemRows = await this.db
      .select({
        item: pbfInvoiceItems,
        medicineName: medicines.name,
        medicineSku: medicines.sku,
        baseUnit: medicines.baseUnit,
      })
      .from(pbfInvoiceItems)
      .innerJoin(medicines, eq(pbfInvoiceItems.medicineId, medicines.id))
      .where(inArray(pbfInvoiceItems.invoiceId, invoiceIds));

    const itemsByInvoice = new Map<string, PbfInvoiceItemDetailDto[]>();
    for (const { item, medicineName, medicineSku, baseUnit } of itemRows) {
      const list = itemsByInvoice.get(item.invoiceId) ?? [];
      list.push({
        id: item.id,
        invoiceId: item.invoiceId,
        medicineId: item.medicineId,
        medicineName,
        medicineSku,
        baseUnit,
        batchId: item.batchId,
        batchNumber: item.batchNumber,
        expiryDate: item.expiryDate,
        uomUnitName: item.uomUnitName,
        qtyInUom: item.qtyInUom,
        multiplierToBase: item.multiplierToBase,
        receivedBaseQty: item.receivedBaseQty,
        purchasePricePerUom: item.purchasePricePerUom,
        costPricePerBaseUnit: Number(item.costPricePerBaseUnit).toFixed(4),
        lineTotal: Number(item.lineTotal),
      });
      itemsByInvoice.set(item.invoiceId, list);
    }

    return invoiceRows.map(
      ({ invoice, supplierName, supplierCode, receivedByFullName }) => ({
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        supplierId: invoice.supplierId,
        supplierName,
        supplierCode,
        receivedByUserId: invoice.receivedByUserId,
        receivedByFullName,
        invoiceDate: invoice.invoiceDate,
        dueDate: invoice.dueDate,
        totalAmount: Number(invoice.totalAmount),
        scanFilePath: invoice.scanFilePath ?? null,
        paymentStatus: invoice.paymentStatus as PaymentStatus,
        notes: invoice.notes ?? null,
        createdAt: invoice.createdAt.toISOString(),
        items: itemsByInvoice.get(invoice.id) ?? [],
      }),
    );
  }

  async findOne(id: string): Promise<PbfInvoiceDetailDto> {
    if (!id || !UUID_REGEX.test(id)) {
      throw new NotFoundException(
        `Pencarian detail faktur PBF gagal dilakukan. Identitas faktur "${id}" bukan format UUID yang sah. Silakan pilih faktur dari daftar penerimaan barang.`,
      );
    }

    const [row] = await this.db
      .select({
        invoice: pbfInvoices,
        supplierName: suppliers.name,
        supplierCode: suppliers.code,
        receivedByFullName: users.fullName,
      })
      .from(pbfInvoices)
      .innerJoin(suppliers, eq(pbfInvoices.supplierId, suppliers.id))
      .innerJoin(users, eq(pbfInvoices.receivedByUserId, users.id))
      .where(eq(pbfInvoices.id, id))
      .limit(1);

    if (!row) {
      throw new NotFoundException(
        `Pencarian detail faktur PBF gagal dilakukan. Faktur dengan ID ${id} tidak ditemukan di basis data. Silakan segarkan halaman daftar faktur PBF.`,
      );
    }

    const itemRows = await this.db
      .select({
        item: pbfInvoiceItems,
        medicineName: medicines.name,
        medicineSku: medicines.sku,
        baseUnit: medicines.baseUnit,
      })
      .from(pbfInvoiceItems)
      .innerJoin(medicines, eq(pbfInvoiceItems.medicineId, medicines.id))
      .where(eq(pbfInvoiceItems.invoiceId, id));

    const items: PbfInvoiceItemDetailDto[] = itemRows.map(
      ({ item, medicineName, medicineSku, baseUnit }) => ({
        id: item.id,
        invoiceId: item.invoiceId,
        medicineId: item.medicineId,
        medicineName,
        medicineSku,
        baseUnit,
        batchId: item.batchId,
        batchNumber: item.batchNumber,
        expiryDate: item.expiryDate,
        uomUnitName: item.uomUnitName,
        qtyInUom: item.qtyInUom,
        multiplierToBase: item.multiplierToBase,
        receivedBaseQty: item.receivedBaseQty,
        purchasePricePerUom: item.purchasePricePerUom,
        costPricePerBaseUnit: Number(item.costPricePerBaseUnit).toFixed(4),
        lineTotal: Number(item.lineTotal),
      }),
    );

    return {
      id: row.invoice.id,
      invoiceNumber: row.invoice.invoiceNumber,
      supplierId: row.invoice.supplierId,
      supplierName: row.supplierName,
      supplierCode: row.supplierCode,
      receivedByUserId: row.invoice.receivedByUserId,
      receivedByFullName: row.receivedByFullName,
      invoiceDate: row.invoice.invoiceDate,
      dueDate: row.invoice.dueDate,
      totalAmount: Number(row.invoice.totalAmount),
      scanFilePath: row.invoice.scanFilePath ?? null,
      paymentStatus: row.invoice.paymentStatus as PaymentStatus,
      notes: row.invoice.notes ?? null,
      createdAt: row.invoice.createdAt.toISOString(),
      items,
    };
  }

  async create(
    dto: CreateInvoiceDto,
    user: JwtUserPayload,
  ): Promise<PbfInvoiceDetailDto> {
    const trimmedInvoiceNumber = dto.invoiceNumber.trim();
    if (!trimmedInvoiceNumber || dto.dueDate.slice(0, 10) < dto.invoiceDate.slice(0, 10)) {
      throw new BadRequestException('Pencatatan faktur gagal. Nomor kosong atau jatuh tempo mendahului tanggal faktur. Isi nomor faktur dan perbaiki kedua tanggal.');
    }

    const [existingInvoice] = await this.db
      .select()
      .from(pbfInvoices)
      .where(sql`lower(${pbfInvoices.invoiceNumber}) = lower(${trimmedInvoiceNumber})`)
      .limit(1);

    if (existingInvoice) {
      throw new ConflictException(
        `Pencatatan faktur PBF gagal karena nomor faktur duplikat. Faktur bernomor "${trimmedInvoiceNumber}" sudah tercatat di sistem dengan ID ${existingInvoice.id}. Silakan periksa kembali nomor faktur fisik dari pemasok.`,
      );
    }

    const [supplier] = await this.db
      .select()
      .from(suppliers)
      .where(eq(suppliers.id, dto.supplierId))
      .limit(1);

    if (!supplier || !supplier.isActive) {
      throw new BadRequestException(
        `Pencatatan faktur PBF gagal diproses. Pemasok dengan ID ${dto.supplierId} tidak ditemukan di basis data. Silakan pilih pemasok PBF yang terdaftar.`,
      );
    }

    const createdInvoiceId = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'pbf-invoice:' + trimmedInvoiceNumber.toLowerCase()}, 0))`);
      const [duplicate] = await tx.select({ id: pbfInvoices.id }).from(pbfInvoices)
        .where(sql`lower(${pbfInvoices.invoiceNumber}) = lower(${trimmedInvoiceNumber})`).limit(1);
      if (duplicate) {
        throw new ConflictException(`Faktur ${trimmedInvoiceNumber} sudah tercatat. Nomor faktur yang sama tidak boleh diterima dua kali. Periksa daftar faktur sebelum melanjutkan.`);
      }
      interface ResolvedInvoiceLine {
        medicineId: string;
        batchNumber: string;
        expiryDate: string;
        uomUnitName: string;
        qtyInUom: number;
        multiplierToBase: number;
        receivedBaseQty: number;
        purchasePricePerUom: number;
        costPricePerBaseUnit: string;
        lineTotal: number;
      }

      const resolvedLines: ResolvedInvoiceLine[] = [];
      let totalAmount = 0;

      // Every stock writer acquires medicine locks in the same order before batch locks.
      const medicineIds = [...new Set(dto.items.map((item) => item.medicineId))].sort();
      for (const medicineId of medicineIds) {
        await tx.select({ id: medicines.id }).from(medicines)
          .where(eq(medicines.id, medicineId)).for('update');
      }

      for (const item of dto.items) {
        const [medicine] = await tx
          .select()
          .from(medicines)
          .where(eq(medicines.id, item.medicineId))
          .limit(1);

        if (!medicine || !medicine.isActive) {
          throw new BadRequestException(
            `Pencatatan faktur PBF gagal diproses. Obat dengan ID ${item.medicineId} pada daftar barang tidak ditemukan di basis data. Silakan pilih obat yang terdaftar di katalog master.`,
          );
        }

        const requestedUnit = item.uomUnitName.trim();
        const [uom] = await tx
          .select()
          .from(medicineUomConversions)
          .where(
            and(
              eq(medicineUomConversions.medicineId, item.medicineId),
              ilike(medicineUomConversions.unitName, requestedUnit),
            ),
          )
          .limit(1);

        if (!uom) {
          throw new BadRequestException(
            `Pencatatan faktur PBF gagal diproses. Satuan "${requestedUnit}" tidak terdaftar pada konversi satuan obat "${medicine.name}" (SKU: ${medicine.sku}). Silakan gunakan satuan yang terdaftar pada obat tersebut atau tambahkan satuan baru di menu Master Obat.`,
          );
        }

        if (!item.batchNumber.trim()) {
          throw new BadRequestException('Penerimaan barang gagal. Nomor batch hanya berisi spasi. Isi nomor batch pada kemasan.');
        }
        const multiplierToBase = uom.multiplierToBase;
        const receivedBaseQty = item.qtyInUom * multiplierToBase;
        const costPricePerBaseUnit = (
          item.purchasePricePerUom / multiplierToBase
        ).toFixed(4);
        const lineTotal = item.qtyInUom * item.purchasePricePerUom;

        totalAmount += lineTotal;
        if (!Number.isSafeInteger(receivedBaseQty) || receivedBaseQty > 2147483647 || !Number.isSafeInteger(totalAmount)) {
          throw new BadRequestException('Penerimaan barang gagal. Jumlah konversi atau total faktur melampaui batas penyimpanan angka. Kurangi kuantitas atau pisahkan faktur.');
        }

        resolvedLines.push({
          medicineId: item.medicineId,
          batchNumber: item.batchNumber.trim(),
          expiryDate: item.expiryDate,
          uomUnitName: uom.unitName,
          qtyInUom: item.qtyInUom,
          multiplierToBase,
          receivedBaseQty,
          purchasePricePerUom: item.purchasePricePerUom,
          costPricePerBaseUnit,
          lineTotal,
        });
      }

      const [insertedInvoice] = await tx
        .insert(pbfInvoices)
        .values({
          invoiceNumber: trimmedInvoiceNumber,
          supplierId: dto.supplierId,
          receivedByUserId: user.id,
          invoiceDate: dto.invoiceDate,
          dueDate: dto.dueDate,
          totalAmount,
          paymentStatus: dto.paymentStatus ?? 'UNPAID',
          notes: dto.notes?.trim() || null,
        })
        .returning();

      resolvedLines.sort((a, b) => a.medicineId.localeCompare(b.medicineId) || a.batchNumber.localeCompare(b.batchNumber));
      for (const line of resolvedLines) {
        const [targetBatch] = await tx
          .insert(medicineBatches)
          .values({
            medicineId: line.medicineId,
            supplierId: dto.supplierId,
            batchNumber: line.batchNumber,
            expiryDate: line.expiryDate,
            initialStock: line.receivedBaseQty,
            currentStock: line.receivedBaseQty,
            costPricePerBaseUnit: line.costPricePerBaseUnit,
          })
          .onConflictDoUpdate({
            target: [medicineBatches.medicineId, medicineBatches.batchNumber, medicineBatches.supplierId],
            set: {
              initialStock: sql`${medicineBatches.initialStock} + ${line.receivedBaseQty}`,
              currentStock: sql`${medicineBatches.currentStock} + ${line.receivedBaseQty}`,
              // Value the remaining lot and incoming units together; sold-unit snapshots stay immutable.
              costPricePerBaseUnit: sql`round((${medicineBatches.currentStock}::numeric * ${medicineBatches.costPricePerBaseUnit} + ${line.receivedBaseQty}::numeric * ${line.costPricePerBaseUnit}::numeric) / (${medicineBatches.currentStock}::numeric + ${line.receivedBaseQty}), 4)`,
            },
            setWhere: and(
              eq(medicineBatches.expiryDate, line.expiryDate),
              sql`${medicineBatches.initialStock}::bigint + ${line.receivedBaseQty} <= 2147483647`,
              sql`${medicineBatches.currentStock}::bigint + ${line.receivedBaseQty} <= 2147483647`,
            ),
          })
          .returning();

        if (!targetBatch) {
          throw new ConflictException(`Penerimaan batch ${line.batchNumber} dibatalkan. Tanggal kedaluwarsa berbeda dari batch tersimpan atau stok melampaui batas 2.147.483.647 satuan. Periksa ED dan jumlah pada faktur; gunakan nomor batch yang sesuai.`);
        }
        const targetBatchId = targetBatch.id;
        const balanceAfter = targetBatch.currentStock;

        await tx.insert(pbfInvoiceItems).values({
          invoiceId: insertedInvoice.id,
          medicineId: line.medicineId,
          batchId: targetBatchId,
          batchNumber: line.batchNumber,
          expiryDate: line.expiryDate,
          uomUnitName: line.uomUnitName,
          qtyInUom: line.qtyInUom,
          multiplierToBase: line.multiplierToBase,
          receivedBaseQty: line.receivedBaseQty,
          purchasePricePerUom: line.purchasePricePerUom,
          costPricePerBaseUnit: line.costPricePerBaseUnit,
          lineTotal: line.lineTotal,
        });

        await tx.insert(stockCards).values({
          medicineId: line.medicineId,
          batchId: targetBatchId,
          actorUserId: user.id,
          movementType: 'IN_INVOICE',
          referenceId: trimmedInvoiceNumber,
          qtyChange: line.receivedBaseQty,
          balanceAfter,
          notes: `Penerimaan faktur PBF ${trimmedInvoiceNumber} (${line.qtyInUom} ${line.uomUnitName})`,
        });
      }

      return insertedInvoice.id;
    });

    return this.findOne(createdInvoiceId);
  }

  async uploadScan(
    id: string,
    file: Express.Multer.File,
  ): Promise<PbfInvoiceDetailDto> {
    if (!id || !UUID_REGEX.test(id)) {
      if (file?.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // Ignore unlink error
        }
      }
      throw new NotFoundException(
        `Pengunggahan pindaian faktur PBF gagal. Identitas faktur "${id}" bukan format UUID yang sah. Silakan pilih faktur PBF yang terdaftar.`,
      );
    }

    const [existing] = await this.db
      .select()
      .from(pbfInvoices)
      .where(eq(pbfInvoices.id, id))
      .limit(1);

    if (!existing) {
      if (file?.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // Ignore unlink error
        }
      }
      throw new NotFoundException(
        `Pengunggahan pindaian faktur PBF gagal. Faktur dengan ID ${id} tidak ditemukan di basis data. Silakan simpan faktur PBF terlebih dahulu sebelum mengunggah berkas pindaian.`,
      );
    }

    const scanFilePath = `/uploads/invoices/${file.filename}`;

    await this.db
      .update(pbfInvoices)
      .set({
        scanFilePath,
      })
      .where(eq(pbfInvoices.id, id));

    return this.findOne(id);
  }

  async resolveScanFile(id: string): Promise<{
    absolutePath: string;
    fileName: string;
    contentType: string;
  }> {
    if (!id || !UUID_REGEX.test(id)) {
      throw new NotFoundException(
        `Pembukaan pindaian faktur PBF gagal. Identitas faktur "${id}" bukan format UUID yang sah. Silakan pilih faktur dari daftar penerimaan barang.`,
      );
    }

    const [invoice] = await this.db
      .select({
        id: pbfInvoices.id,
        invoiceNumber: pbfInvoices.invoiceNumber,
        scanFilePath: pbfInvoices.scanFilePath,
      })
      .from(pbfInvoices)
      .where(eq(pbfInvoices.id, id))
      .limit(1);

    if (!invoice) {
      throw new NotFoundException(
        `Pembukaan pindaian faktur PBF gagal. Faktur dengan ID ${id} tidak ditemukan di basis data. Silakan segarkan daftar faktur PBF.`,
      );
    }

    const rawPath = invoice.scanFilePath?.trim() ?? '';
    if (!rawPath) {
      throw new NotFoundException(
        `Pindaian faktur ${invoice.invoiceNumber} belum tersedia. Belum ada berkas pindaian yang terhubung ke faktur ini. Silakan unggah pindaian faktur melalui tombol unggah pada baris terkait.`,
      );
    }

    const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const stripped = normalized.startsWith('uploads/invoices/')
      ? normalized.slice('uploads/invoices/'.length)
      : normalized;

    if (
      !stripped ||
      stripped.includes('/') ||
      stripped.includes('\\') ||
      stripped.includes('..') ||
      stripped.includes('\0')
    ) {
      throw new NotFoundException(
        `Pembukaan pindaian faktur ${invoice.invoiceNumber} ditolak karena lokasi berkas tidak valid. Silakan unggah ulang berkas pindaian faktur yang sah.`,
      );
    }

    const uploadsRoot = resolve(
      process.env.UPLOAD_DIR || join(process.cwd(), 'uploads'),
    );
    const invoicesDir = resolve(uploadsRoot, 'invoices');
    const candidatePath = resolve(invoicesDir, stripped);

    if (!candidatePath.startsWith(invoicesDir + sep)) {
      throw new NotFoundException(
        `Pembukaan pindaian faktur ${invoice.invoiceNumber} ditolak karena jalur berkas keluar dari direktori penyimpanan faktur. Silakan unggah ulang berkas pindaian faktur.`,
      );
    }

    if (!fs.existsSync(candidatePath) || !fs.statSync(candidatePath).isFile()) {
      throw new NotFoundException(
        `Berkas pindaian untuk faktur ${invoice.invoiceNumber} tidak ditemukan di penyimpanan server. Berkas mungkin terhapus atau belum ikut dipulihkan pada volume unggahan. Silakan unggah kembali pindaian faktur tersebut.`,
      );
    }

    return {
      absolutePath: candidatePath,
      fileName: stripped,
      contentType: this.resolveScanContentType(stripped),
    };
  }

  private resolveScanContentType(fileName: string): string {
    switch (extname(fileName).toLowerCase()) {
      case '.pdf':
        return 'application/pdf';
      case '.png':
        return 'image/png';
      case '.jpg':
      case '.jpeg':
        return 'image/jpeg';
      case '.webp':
        return 'image/webp';
      default:
        return 'application/octet-stream';
    }
  }
}
