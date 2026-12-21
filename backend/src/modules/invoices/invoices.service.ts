import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { and, asc, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import * as fs from 'fs';
import { extname, join, resolve, sep } from 'path';
import {
  CreateMarketplaceReceiptRequestDto,
  CreateMarketplaceReceiptResponseDto,
  MarketplacePurchaseOrderReceiptContextDto,
  PaymentStatus,
} from '@shared/api-contracts';
import { JwtUserPayload } from '../../common/decorators/current-user.decorator';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import {
  invoiceReceiptAttempts,
  type InvoiceReceiptProgressSnapshot,
  marketplacePurchaseRequestGroups,
  marketplacePurchaseRequestRequirements,
  medicineBatches,
  medicines,
  medicineUomConversions,
  pbfInvoiceItems,
  pbfInvoices,
  purchaseOrderItems,
  purchaseOrders,
  stockCards,
  supplierOfferVersions,
  suppliers,
  users,
} from '../../db/operational.schema';
import { CreateInvoiceDto } from './dto/create-invoice.dto';

type InvoiceTransaction = Parameters<Parameters<DrizzleDB['transaction']>[0]>[0];
type InvoiceExecutor = DrizzleDB | InvoiceTransaction;

interface ReceiptCreationOptions {
  purchaseOrderId: string;
  idempotencyKey: string;
  requestHash: string;
  purchaseOrderItemIds: string[];
}

interface MarketplaceReceiptValidation {
  requestId: string;
  uomsByPurchaseOrderItemId: Map<string, { unitName: string; multiplierToBase: number }>;
}

interface InvoiceCreationResult {
  invoiceId: string;
  progressAtPosting: InvoiceReceiptProgressSnapshot | null;
  replayed: boolean;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PbfInvoiceItemDetailDto {
  id: string;
  invoiceId: string;
  purchaseOrderItemId: string | null;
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
  purchaseOrderId: string | null;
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
        purchaseOrderItemId: item.purchaseOrderItemId ?? null,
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
        purchaseOrderId: invoice.purchaseOrderId ?? null,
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
        purchaseOrderItemId: item.purchaseOrderItemId ?? null,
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
      purchaseOrderId: row.invoice.purchaseOrderId ?? null,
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
  ): Promise<PbfInvoiceDetailDto>;
  async create(
    dto: CreateInvoiceDto,
    user: JwtUserPayload,
    receipt: ReceiptCreationOptions,
  ): Promise<CreateMarketplaceReceiptResponseDto>;
  async create(
    dto: CreateInvoiceDto,
    user: JwtUserPayload,
    receipt?: ReceiptCreationOptions,
  ): Promise<PbfInvoiceDetailDto | CreateMarketplaceReceiptResponseDto> {
    const trimmedInvoiceNumber = dto.invoiceNumber.trim();
    if (!trimmedInvoiceNumber || dto.dueDate.slice(0, 10) < dto.invoiceDate.slice(0, 10)) {
      throw new BadRequestException('Pencatatan faktur gagal. Nomor kosong atau jatuh tempo mendahului tanggal faktur. Isi nomor faktur dan perbaiki kedua tanggal.');
    }

    if (!receipt) {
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
    }

    const [supplier] = await this.db
      .select()
      .from(suppliers)
      .where(eq(suppliers.id, dto.supplierId))
      .limit(1);

    if (!supplier || (!supplier.isActive && !receipt)) {
      throw new BadRequestException(
        `Pencatatan faktur PBF gagal diproses. Pemasok dengan ID ${dto.supplierId} tidak ditemukan di basis data. Silakan pilih pemasok PBF yang terdaftar.`,
      );
    }

    const result = await this.db.transaction(async (tx): Promise<InvoiceCreationResult> => {
      if (receipt) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'pbf-receipt:' + receipt.idempotencyKey}, 0))`);
        const [existingAttempt] = await tx.select().from(invoiceReceiptAttempts)
          .where(eq(invoiceReceiptAttempts.idempotencyKey, receipt.idempotencyKey)).limit(1);
        if (existingAttempt) {
          if (existingAttempt.purchaseOrderId !== receipt.purchaseOrderId || existingAttempt.requestHash !== receipt.requestHash) {
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_KEY_CONFLICT',
              message: `Kunci penerimaan ${receipt.idempotencyKey} sudah terikat pada SP atau isi faktur yang berbeda. Buka riwayat SP untuk memeriksa hasil sebelumnya; gunakan kunci baru hanya untuk faktur yang benar-benar berbeda.`,
            });
          }
          return {
            invoiceId: existingAttempt.invoiceId,
            progressAtPosting: existingAttempt.progressAtPosting,
            replayed: true,
          };
        }
      }
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'pbf-invoice:' + trimmedInvoiceNumber.toLowerCase()}, 0))`);
      const [duplicate] = await tx.select({ id: pbfInvoices.id }).from(pbfInvoices)
        .where(sql`lower(${pbfInvoices.invoiceNumber}) = lower(${trimmedInvoiceNumber})`).limit(1);
      if (duplicate) {
        throw new ConflictException({
          errorCode: 'INVOICE_NUMBER_ALREADY_USED',
          message: `Faktur ${trimmedInvoiceNumber} sudah tercatat dengan ID ${duplicate.id}. Periksa daftar faktur dan gunakan nomor fisik yang benar.`,
        });
      }
      const receiptValidation = receipt
        ? await this.assertMarketplaceReceiptWithinTransaction(tx, receipt, dto)
        : null;
      const requestId = receiptValidation?.requestId ?? null;
      interface ResolvedInvoiceLine {
        purchaseOrderItemId: string | null;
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

      for (const [index, item] of dto.items.entries()) {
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
        const purchaseOrderItemId = receipt?.purchaseOrderItemIds[index];
        const uom = receiptValidation && purchaseOrderItemId
          ? receiptValidation.uomsByPurchaseOrderItemId.get(purchaseOrderItemId)
          : (await tx
              .select()
              .from(medicineUomConversions)
              .where(and(
                eq(medicineUomConversions.medicineId, item.medicineId),
                ilike(medicineUomConversions.unitName, requestedUnit),
              ))
              .limit(1))[0];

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
          purchaseOrderItemId: purchaseOrderItemId ?? null,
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
          purchaseOrderId: receipt?.purchaseOrderId ?? null,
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
          throw new ConflictException({
            errorCode: 'RECEIPT_BATCH_CONFLICT',
            message: `Penerimaan batch ${line.batchNumber} dibatalkan. ED batch tersimpan berbeda dari ED faktur atau stok akan melampaui batas 2.147.483.647 satuan. Koreksi nomor batch, ED, atau jumlah lalu kirim ulang faktur.`,
          });
        }
        const targetBatchId = targetBatch.id;
        const balanceAfter = targetBatch.currentStock;

        await tx.insert(pbfInvoiceItems).values({
          invoiceId: insertedInvoice.id,
          purchaseOrderItemId: line.purchaseOrderItemId,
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

      let progressAtPosting: InvoiceReceiptProgressSnapshot | null = null;
      if (receipt && requestId) {
        progressAtPosting = await this.buildReceiptProgress(tx, receipt.purchaseOrderId, requestId);
        if (progressAtPosting.purchaseOrder.receiptStatus === 'COMPLETE') {
          await tx.update(purchaseOrders).set({ status: 'RECEIVED' })
            .where(eq(purchaseOrders.id, receipt.purchaseOrderId));
        }
        await tx.insert(invoiceReceiptAttempts).values({
          idempotencyKey: receipt.idempotencyKey,
          requestHash: receipt.requestHash,
          purchaseOrderId: receipt.purchaseOrderId,
          invoiceId: insertedInvoice.id,
          progressAtPosting,
        });
      }
      return { invoiceId: insertedInvoice.id, progressAtPosting, replayed: false };
    });

    const invoice = await this.findOne(result.invoiceId);
    if (!receipt) return invoice;
    if (!result.progressAtPosting) {
      throw new ConflictException({
        errorCode: 'RECEIPT_RESULT_MISSING',
        message: `Faktur ${invoice.invoiceNumber} tersimpan, tetapi ringkasan progres SP tidak tersedia. Muat ulang detail SP sebelum mengirim faktur kembali.`,
      });
    }
    return {
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        purchaseOrderId: invoice.purchaseOrderId ?? receipt.purchaseOrderId,
        totalAmount: invoice.totalAmount,
        items: invoice.items.map((item) => ({
          purchaseOrderItemId: item.purchaseOrderItemId ?? '',
          batchNumber: item.batchNumber,
          qtyInUom: item.qtyInUom,
          multiplierToBase: item.multiplierToBase,
          receivedBaseQty: item.receivedBaseQty,
          purchasePricePerUom: item.purchasePricePerUom,
        })),
      },
      progressAtPosting: result.progressAtPosting,
      replayed: result.replayed,
    };
  }

  async getMarketplaceReceiptContext(
    purchaseOrderId: string,
  ): Promise<MarketplacePurchaseOrderReceiptContextDto> {
    if (!UUID_REGEX.test(purchaseOrderId)) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: 'Konteks penerimaan tidak ditemukan karena ID SP bukan UUID yang sah. Pilih SP dari Pesanan terbaru lalu buka kembali.',
      });
    }
    const [order] = await this.db.select({
      purchaseOrder: purchaseOrders,
      supplierName: suppliers.name,
      requestId: marketplacePurchaseRequestGroups.requestId,
    }).from(purchaseOrders)
      .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
      .leftJoin(marketplacePurchaseRequestGroups,
        eq(marketplacePurchaseRequestGroups.purchaseOrderId, purchaseOrders.id))
      .where(eq(purchaseOrders.id, purchaseOrderId))
      .limit(1);
    if (!order) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: `Konteks penerimaan gagal dimuat karena SP ${purchaseOrderId} tidak ditemukan. Segarkan Pesanan terbaru dan pilih SP yang tersimpan.`,
      });
    }
    if (!order.requestId) {
      throw new ConflictException({
        errorCode: 'RECEIPT_NOT_MARKETPLACE_ORDER',
        message: `SP ${order.purchaseOrder.spNumber} tidak memiliki snapshot kebutuhan marketplace. Catat faktur melalui Faktur masuk agar data manual tetap terjaga.`,
      });
    }
    const rows = await this.loadMarketplacePurchaseOrderLines(this.db, purchaseOrderId);
    const progress = await this.buildReceiptProgress(this.db, purchaseOrderId, order.requestId);
    const progressByItem = new Map(
      progress.purchaseOrder.items.map((item) => [item.purchaseOrderItemId, item]),
    );
    const medicineIds = [...new Set(rows.map((row) => row.item.medicineId))];
    const conversions = medicineIds.length > 0
      ? await this.db.select().from(medicineUomConversions)
        .where(inArray(medicineUomConversions.medicineId, medicineIds))
      : [];
    const receipts = await this.db.select({
      id: pbfInvoices.id,
      invoiceNumber: pbfInvoices.invoiceNumber,
      invoiceDate: pbfInvoices.invoiceDate,
      totalAmount: pbfInvoices.totalAmount,
      createdAt: pbfInvoices.createdAt,
    }).from(pbfInvoices)
      .where(eq(pbfInvoices.purchaseOrderId, purchaseOrderId))
      .orderBy(desc(pbfInvoices.createdAt));

    const items = rows.map(({ item, medicine, offer }) => {
      const itemProgress = progressByItem.get(item.id);
      const multiplier = offer?.multiplierToBase ?? item.unitsPerPack ?? 0;
      const matchingConversions = offer ? conversions.filter((conversion) =>
        conversion.medicineId === item.medicineId &&
        conversion.unitName.toLocaleLowerCase('id') === offer.catalogUnitName.toLocaleLowerCase('id'),
      ) : [];
      const currentConversion = offer
        ? matchingConversions.find((conversion) => conversion.unitName === offer.catalogUnitName) ??
          (matchingConversions.length === 1 ? matchingConversions[0] : undefined)
        : undefined;
      const validSnapshot = Boolean(
        item.marketplaceRequirementId && item.offerVersionId && offer &&
        item.quantityPacks && item.packageLabel && item.unitsPerPack &&
        item.orderedBaseQty === item.quantityPacks * item.unitsPerPack &&
        offer.medicineId === item.medicineId && offer.baseUnit === medicine.baseUnit &&
        offer.unitsPerPack === item.unitsPerPack && offer.multiplierToBase === item.unitsPerPack,
      );
      const validConversion = Boolean(
        validSnapshot && medicine.isActive && currentConversion && offer &&
        currentConversion.multiplierToBase === offer.multiplierToBase,
      );
      const receivedBaseQty = itemProgress?.receivedBaseQty ?? 0;
      const remainingBaseQty = itemProgress?.remainingBaseQty ?? item.orderedBaseQty;
      let blockedReason: string | null = null;
      if (!validSnapshot) {
        blockedReason = 'Snapshot kemasan SP tidak lengkap. Periksa detail SP sebelum menerima barang.';
      } else if (!medicine.isActive) {
        blockedReason = `Obat ${medicine.name} (SKU ${medicine.sku}) sudah dinonaktifkan. Aktifkan kembali obat sebelum menerima faktur.`;
      } else if (!validConversion) {
        blockedReason = `Konversi ${offer?.catalogUnitName ?? item.packageLabel ?? 'kemasan'} tidak lagi cocok dengan snapshot SP. Periksa konversi obat ${medicine.name} sebelum menerima faktur.`;
      } else if (remainingBaseQty === 0) {
        blockedReason = 'Jumlah pada baris SP sudah diterima seluruhnya.';
      }
      const safeMultiplier = multiplier > 0 ? multiplier : 1;
      return {
        purchaseOrderItemId: item.id,
        medicineId: item.medicineId,
        medicineName: medicine.name,
        medicineSku: medicine.sku,
        baseUnit: medicine.baseUnit,
        uomUnitName: offer?.catalogUnitName ?? item.packageLabel ?? '',
        multiplierToBase: multiplier,
        orderedQtyInUom: item.quantityPacks ?? 0,
        receivedQtyInUom: receivedBaseQty / safeMultiplier,
        remainingQtyInUom: remainingBaseQty / safeMultiplier,
        orderedBaseQty: item.orderedBaseQty,
        receivedBaseQty,
        remainingBaseQty,
        orderedPricePerUom: item.pricePerPack ?? 0,
        receivable: blockedReason === null,
        blockedReason,
      };
    });
    return {
      purchaseOrderId,
      spNumber: order.purchaseOrder.spNumber,
      requestId: order.requestId,
      supplier: { id: order.purchaseOrder.supplierId, name: order.supplierName },
      receiptStatus: progress.purchaseOrder.receiptStatus,
      items,
      receipts: receipts.map((receipt) => ({
        invoiceId: receipt.id,
        invoiceNumber: receipt.invoiceNumber,
        invoiceDate: receipt.invoiceDate,
        totalAmount: Number(receipt.totalAmount),
        createdAt: receipt.createdAt.toISOString(),
      })),
    };
  }

  async getMarketplaceReceiptProgressByPurchaseOrderIds(purchaseOrderIds: string[]) {
    const ids = [...new Set(purchaseOrderIds.filter((id) => UUID_REGEX.test(id)))];
    if (ids.length === 0) return new Map();
    const rows = await this.db.select({
      purchaseOrderId: purchaseOrderItems.purchaseOrderId,
      purchaseOrderItemId: purchaseOrderItems.id,
      orderedBaseQty: purchaseOrderItems.orderedBaseQty,
      quantityPacks: purchaseOrderItems.quantityPacks,
      unitsPerPack: purchaseOrderItems.unitsPerPack,
      receivedBaseQty: sql<number>`coalesce(sum(case when ${pbfInvoices.id} is not null then ${pbfInvoiceItems.receivedBaseQty} else 0 end), 0)::int`,
    }).from(purchaseOrderItems)
      .leftJoin(pbfInvoiceItems, eq(pbfInvoiceItems.purchaseOrderItemId, purchaseOrderItems.id))
      .leftJoin(pbfInvoices, and(
        eq(pbfInvoices.id, pbfInvoiceItems.invoiceId),
        eq(pbfInvoices.purchaseOrderId, purchaseOrderItems.purchaseOrderId),
      ))
      .where(inArray(purchaseOrderItems.purchaseOrderId, ids))
      .groupBy(
        purchaseOrderItems.purchaseOrderId,
        purchaseOrderItems.id,
        purchaseOrderItems.orderedBaseQty,
        purchaseOrderItems.quantityPacks,
        purchaseOrderItems.unitsPerPack,
      );
    const itemsByOrder = new Map<string, Array<{
      purchaseOrderItemId: string;
      receivedBaseQty: number;
      remainingBaseQty: number;
      receivedPacks: number;
      remainingPacks: number;
    }>>();
    for (const row of rows) {
      const multiplier = row.unitsPerPack && row.unitsPerPack > 0 ? row.unitsPerPack : 1;
      const orderedBaseQty = Number(row.orderedBaseQty);
      const receivedBaseQty = Number(row.receivedBaseQty);
      const remainingBaseQty = Math.max(0, orderedBaseQty - receivedBaseQty);
      const items = itemsByOrder.get(row.purchaseOrderId) ?? [];
      items.push({
        purchaseOrderItemId: row.purchaseOrderItemId,
        receivedBaseQty,
        remainingBaseQty,
        receivedPacks: receivedBaseQty / multiplier,
        remainingPacks: remainingBaseQty / multiplier,
      });
      itemsByOrder.set(row.purchaseOrderId, items);
    }
    return new Map([...itemsByOrder].map(([purchaseOrderId, items]) => {
      const complete = items.length > 0 && items.every((item) => item.remainingBaseQty === 0);
      const anyReceived = items.some((item) => item.receivedBaseQty > 0);
      const receiptStatus = complete ? 'COMPLETE' as const
        : anyReceived ? 'PARTIALLY_RECEIVED' as const : 'NOT_RECEIVED' as const;
      return [purchaseOrderId, { receiptStatus, items }] as const;
    }));
  }

  async createMarketplaceReceipt(
    purchaseOrderId: string,
    idempotencyKey: string,
    request: CreateMarketplaceReceiptRequestDto,
    user: JwtUserPayload,
  ): Promise<CreateMarketplaceReceiptResponseDto> {
    const normalizedKey = idempotencyKey.trim();
    if (!/^[!-~]{1,128}$/u.test(normalizedKey)) {
      throw new BadRequestException({
        errorCode: 'BAD_REQUEST',
        message: 'Penerimaan faktur belum diproses karena Idempotency-Key harus berisi 1 sampai 128 karakter cetak tanpa spasi. Buat kunci lalu kirim ulang faktur.',
      });
    }
    const normalizedPurchaseOrderId = purchaseOrderId.toLowerCase();
    const normalizedItems = this.normalizeReceiptItems(request.items);
    const trimmedInvoiceNumber = request.invoiceNumber.trim();
    const requestHash = createHash('sha256').update(JSON.stringify({
      purchaseOrderId: normalizedPurchaseOrderId,
      invoiceNumber: trimmedInvoiceNumber.toLocaleLowerCase('id'),
      invoiceDate: request.invoiceDate,
      dueDate: request.dueDate,
      notes: request.notes?.trim() || null,
      items: normalizedItems,
    })).digest('hex');
    const context = await this.getMarketplaceReceiptContext(normalizedPurchaseOrderId);
    const itemById = new Map(context.items.map((item) => [item.purchaseOrderItemId, item]));
    const invalidItemId = normalizedItems.find((item) => !itemById.has(item.purchaseOrderItemId));
    if (invalidItemId) {
      throw new UnprocessableEntityException({
        errorCode: 'RECEIPT_ITEM_NOT_IN_ORDER',
        message: `Baris ${invalidItemId.purchaseOrderItemId} bukan bagian dari SP ${context.spNumber}. Pilih obat dari konteks SP yang benar lalu kirim ulang.`,
      });
    }
    const dto: CreateInvoiceDto = {
      invoiceNumber: trimmedInvoiceNumber,
      supplierId: context.supplier.id,
      invoiceDate: request.invoiceDate,
      dueDate: request.dueDate,
      paymentStatus: 'UNPAID',
      notes: request.notes?.trim() || undefined,
      items: normalizedItems.map((item) => {
        const orderItem = itemById.get(item.purchaseOrderItemId)!;
        return {
          medicineId: orderItem.medicineId,
          batchNumber: item.batchNumber,
          expiryDate: item.expiryDate,
          uomUnitName: orderItem.uomUnitName,
          qtyInUom: item.qtyInUom,
          purchasePricePerUom: item.purchasePricePerUom,
        };
      }),
    };
    return this.create(dto, user, {
      purchaseOrderId: normalizedPurchaseOrderId,
      idempotencyKey: normalizedKey,
      requestHash,
      purchaseOrderItemIds: normalizedItems.map((item) => item.purchaseOrderItemId),
    });
  }

  private normalizeReceiptItems(
    items: CreateMarketplaceReceiptRequestDto['items'],
  ): CreateMarketplaceReceiptRequestDto['items'] {
    if (!Array.isArray(items) || items.length < 1 || items.length > 200) {
      throw new BadRequestException({
        errorCode: 'BAD_REQUEST',
        message: 'Faktur harus memuat 1 sampai 200 baris batch. Tambahkan barang yang datang lalu kirim ulang faktur.',
      });
    }
    const normalized = new Map<string, CreateMarketplaceReceiptRequestDto['items'][number]>();
    for (const [index, raw] of items.entries()) {
      const item = {
        purchaseOrderItemId: raw.purchaseOrderItemId.toLowerCase(),
        batchNumber: raw.batchNumber.trim(),
        expiryDate: raw.expiryDate,
        qtyInUom: raw.qtyInUom,
        purchasePricePerUom: raw.purchasePricePerUom,
      };
      if (!UUID_REGEX.test(item.purchaseOrderItemId) || item.batchNumber.length < 1 || item.batchNumber.length > 100 ||
        !/^\d{4}-\d{2}-\d{2}$/u.test(item.expiryDate) || !Number.isSafeInteger(item.qtyInUom) ||
        item.qtyInUom < 1 || item.qtyInUom > 1_000_000 || !Number.isSafeInteger(item.purchasePricePerUom) ||
        item.purchasePricePerUom < 0 || item.purchasePricePerUom > 2_147_483_647) {
        throw new BadRequestException({
          errorCode: 'BAD_REQUEST',
          message: `Baris faktur ${index + 1} memiliki ID SP, nomor batch, tanggal ED, jumlah, atau harga yang tidak sah. Periksa semua kolom baris lalu kirim ulang.`,
        });
      }
      const batchKey = `${item.purchaseOrderItemId}\u0000${item.batchNumber}`;
      const existing = normalized.get(batchKey);
      if (existing) {
        if (existing.expiryDate !== item.expiryDate || existing.purchasePricePerUom !== item.purchasePricePerUom) {
          throw new BadRequestException({
            errorCode: 'BAD_REQUEST',
            message: `Baris ${index + 1} mengulang nomor batch ${item.batchNumber} dengan ED atau harga berbeda. Gabungkan jumlah dalam satu baris batch atau gunakan nomor batch yang benar.`,
          });
        }
        const combinedQty = existing.qtyInUom + item.qtyInUom;
        if (!Number.isSafeInteger(combinedQty) || combinedQty > 1_000_000) {
          throw new BadRequestException({
            errorCode: 'BAD_REQUEST',
            message: `Jumlah gabungan batch ${item.batchNumber} melebihi 1.000.000 kemasan. Pisahkan penerimaan ke faktur berbeda.`,
          });
        }
        existing.qtyInUom = combinedQty;
      } else normalized.set(batchKey, item);
    }
    return [...normalized.values()].sort((a, b) =>
      a.purchaseOrderItemId.localeCompare(b.purchaseOrderItemId) || a.batchNumber.localeCompare(b.batchNumber),
    );
  }

  private async loadMarketplacePurchaseOrderLines(executor: InvoiceExecutor, purchaseOrderId: string) {
    return executor.select({ item: purchaseOrderItems, medicine: medicines, offer: supplierOfferVersions })
      .from(purchaseOrderItems)
      .innerJoin(medicines, eq(purchaseOrderItems.medicineId, medicines.id))
      .leftJoin(supplierOfferVersions, eq(purchaseOrderItems.offerVersionId, supplierOfferVersions.id))
      .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId))
      .orderBy(asc(purchaseOrderItems.id));
  }

  private async assertMarketplaceReceiptWithinTransaction(
    tx: InvoiceTransaction,
    receipt: ReceiptCreationOptions,
    dto: CreateInvoiceDto,
  ): Promise<MarketplaceReceiptValidation> {
    const [purchaseOrder] = await tx.select().from(purchaseOrders)
      .where(eq(purchaseOrders.id, receipt.purchaseOrderId)).for('update').limit(1);
    if (!purchaseOrder) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: `Penerimaan gagal karena SP ${receipt.purchaseOrderId} tidak ditemukan. Segarkan Pesanan terbaru lalu pilih SP yang tersimpan.`,
      });
    }
    const [group] = await tx.select({ requestId: marketplacePurchaseRequestGroups.requestId })
      .from(marketplacePurchaseRequestGroups)
      .where(eq(marketplacePurchaseRequestGroups.purchaseOrderId, receipt.purchaseOrderId))
      .limit(1);
    if (!group) {
      throw new ConflictException({
        errorCode: 'RECEIPT_NOT_MARKETPLACE_ORDER',
        message: `SP ${purchaseOrder.spNumber} tidak memiliki kebutuhan marketplace. Catat faktur melalui Faktur masuk agar penerimaan manual tetap tercatat.`,
      });
    }
    const lockedLines = await tx.select({ id: purchaseOrderItems.id })
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.purchaseOrderId, receipt.purchaseOrderId))
      .orderBy(asc(purchaseOrderItems.id))
      .for('update');
    const lines = await this.loadMarketplacePurchaseOrderLines(tx, receipt.purchaseOrderId);
    const lineById = new Map(lines.map((row) => [row.item.id, row]));
    const requestedIds = [...new Set(receipt.purchaseOrderItemIds)];
    const foreignId = requestedIds.find((id) => !lineById.has(id));
    if (foreignId || lockedLines.length !== lines.length || receipt.purchaseOrderItemIds.length !== dto.items.length) {
      throw new UnprocessableEntityException({
        errorCode: 'RECEIPT_ITEM_NOT_IN_ORDER',
        message: `Item faktur ${foreignId ?? 'yang tidak dikenali'} bukan baris SP ${purchaseOrder.spNumber}. Pilih barang dari konteks SP yang benar lalu kirim ulang.`,
      });
    }
    if (lines.some((row) => !row.item.marketplaceRequirementId || !row.item.offerVersionId || !row.offer)) {
      throw new ConflictException({
        errorCode: 'RECEIPT_NOT_MARKETPLACE_ORDER',
        message: `SP ${purchaseOrder.spNumber} memiliki baris tanpa snapshot penawaran marketplace. Gunakan jalur Faktur masuk manual untuk mencatat penerimaan ini.`,
      });
    }
    if (purchaseOrder.supplierId !== dto.supplierId) {
      throw new ConflictException({
        errorCode: 'RECEIPT_SUPPLIER_MISMATCH',
        message: `Pemasok pada faktur tidak cocok dengan PBF pada SP ${purchaseOrder.spNumber}. Gunakan faktur PBF yang menerbitkan SP tersebut.`,
      });
    }
    const medicineIds = [...new Set(requestedIds.map((id) => lineById.get(id)!.item.medicineId))].sort();
    for (const medicineId of medicineIds) {
      await tx.select({ id: medicines.id }).from(medicines)
        .where(eq(medicines.id, medicineId)).for('update');
    }
    const conversions = medicineIds.length > 0
      ? await tx.select().from(medicineUomConversions)
        .where(inArray(medicineUomConversions.medicineId, medicineIds))
      : [];
    const uomsByPurchaseOrderItemId = new Map<string, { unitName: string; multiplierToBase: number }>();
    for (const [index, item] of dto.items.entries()) {
      const purchaseOrderItemId = receipt.purchaseOrderItemIds[index];
      const row = lineById.get(purchaseOrderItemId);
      if (!row) {
        throw new UnprocessableEntityException({
          errorCode: 'RECEIPT_ITEM_NOT_IN_ORDER',
          message: `Baris faktur ${index + 1} bukan bagian dari SP ${purchaseOrder.spNumber}. Pilih kembali obat dari konteks SP.`,
        });
      }
      const offer = row.offer!;
      const matchingConversions = conversions.filter((conversion) =>
        conversion.medicineId === row.item.medicineId &&
        conversion.unitName.toLocaleLowerCase('id') === offer.catalogUnitName.toLocaleLowerCase('id'),
      );
      const currentConversion = matchingConversions.find((conversion) =>
        conversion.unitName === offer.catalogUnitName,
      ) ?? (matchingConversions.length === 1 ? matchingConversions[0] : undefined);
      const validConversion = currentConversion?.multiplierToBase === offer.multiplierToBase;
      const validSnapshot = row.medicine.isActive && row.medicine.baseUnit === offer.baseUnit &&
        row.item.quantityPacks !== null && row.item.unitsPerPack !== null &&
        row.item.orderedBaseQty === row.item.quantityPacks * row.item.unitsPerPack &&
        row.item.unitsPerPack === offer.unitsPerPack && row.item.unitsPerPack === offer.multiplierToBase &&
        validConversion && item.medicineId === row.item.medicineId &&
        item.uomUnitName.toLocaleLowerCase('id') === offer.catalogUnitName.toLocaleLowerCase('id');
      if (!validSnapshot || !currentConversion) {
        throw new ConflictException({
          errorCode: 'RECEIPT_CATALOG_CHANGED',
          message: `Penerimaan ${row.medicine.name} ditahan karena konversi katalog saat ini berbeda dari snapshot SP ${purchaseOrder.spNumber}. Periksa konversi ${offer.catalogUnitName} menjadi ${offer.baseUnit}, lalu muat ulang konteks SP.`,
          details: {
            purchaseOrderItemId,
            expectedUnitName: offer.catalogUnitName,
            expectedMultiplierToBase: offer.multiplierToBase,
            currentBaseUnit: row.medicine.baseUnit,
          },
        });
      }
      uomsByPurchaseOrderItemId.set(purchaseOrderItemId, {
        unitName: currentConversion.unitName,
        multiplierToBase: currentConversion.multiplierToBase,
      });
    }
    const currentReceived = await this.receivedByPurchaseOrderItem(
      tx,
      receipt.purchaseOrderId,
      [...new Set(receipt.purchaseOrderItemIds)],
    );
    const requestedBase = new Map<string, number>();
    for (const [index, item] of dto.items.entries()) {
      const poItemId = receipt.purchaseOrderItemIds[index];
      const multiplier = lineById.get(poItemId)!.offer!.multiplierToBase;
      requestedBase.set(poItemId, (requestedBase.get(poItemId) ?? 0) + item.qtyInUom * multiplier);
    }
    for (const [poItemId, requestedBaseQty] of requestedBase) {
      const row = lineById.get(poItemId)!;
      const remainingBaseQty = Math.max(0, row.item.orderedBaseQty - (currentReceived.get(poItemId) ?? 0));
      if (requestedBaseQty > remainingBaseQty) {
        const multiplier = row.offer!.multiplierToBase;
        throw new ConflictException({
          errorCode: 'RECEIPT_EXCEEDS_REMAINING',
          message: `Faktur berisi ${requestedBaseQty / multiplier} ${row.offer!.catalogUnitName}, sedangkan sisa SP ${purchaseOrder.spNumber} hanya ${remainingBaseQty / multiplier} ${row.offer!.catalogUnitName}. Segarkan konteks SP dan koreksi jumlah faktur.`,
          details: {
            purchaseOrderItemId: poItemId,
            remainingBaseQty,
            requestedBaseQty,
            multiplierToBase: multiplier,
            uomUnitName: row.offer!.catalogUnitName,
          },
        });
      }
    }
    return { requestId: group.requestId, uomsByPurchaseOrderItemId };
  }

  private async receivedByPurchaseOrderItem(
    executor: InvoiceExecutor,
    purchaseOrderId: string,
    itemIds: string[],
  ): Promise<Map<string, number>> {
    if (itemIds.length === 0) return new Map();
    const rows = await executor.select({
      purchaseOrderItemId: pbfInvoiceItems.purchaseOrderItemId,
      receivedBaseQty: sql<number>`coalesce(sum(${pbfInvoiceItems.receivedBaseQty}), 0)::int`,
    }).from(pbfInvoiceItems)
      .innerJoin(pbfInvoices, and(
        eq(pbfInvoiceItems.invoiceId, pbfInvoices.id),
        eq(pbfInvoices.purchaseOrderId, purchaseOrderId),
      ))
      .where(inArray(pbfInvoiceItems.purchaseOrderItemId, itemIds))
      .groupBy(pbfInvoiceItems.purchaseOrderItemId);
    return new Map(rows.flatMap((row) => row.purchaseOrderItemId
      ? [[row.purchaseOrderItemId, Number(row.receivedBaseQty)] as const]
      : []));
  }

  private async buildReceiptProgress(
    executor: InvoiceExecutor,
    purchaseOrderId: string,
    requestId: string,
  ): Promise<InvoiceReceiptProgressSnapshot> {
    const orderLines = await executor.select({
      id: purchaseOrderItems.id,
      orderedBaseQty: purchaseOrderItems.orderedBaseQty,
    }).from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId))
      .orderBy(asc(purchaseOrderItems.id));
    const receivedByItem = await this.receivedByPurchaseOrderItem(
      executor,
      purchaseOrderId,
      orderLines.map((item) => item.id),
    );
    const items = orderLines.map((item) => {
      const receivedBaseQty = receivedByItem.get(item.id) ?? 0;
      return {
        purchaseOrderItemId: item.id,
        orderedBaseQty: item.orderedBaseQty,
        receivedBaseQty,
        remainingBaseQty: Math.max(0, item.orderedBaseQty - receivedBaseQty),
      };
    });
    const anyReceived = items.some((item) => item.receivedBaseQty > 0);
    const complete = items.length > 0 && items.every((item) => item.remainingBaseQty === 0);
    const requirements = await executor.select({
      id: marketplacePurchaseRequestRequirements.id,
      medicineId: marketplacePurchaseRequestRequirements.medicineId,
      baseUnit: marketplacePurchaseRequestRequirements.baseUnit,
      requestedBaseQty: marketplacePurchaseRequestRequirements.requestedBaseQty,
    }).from(marketplacePurchaseRequestRequirements)
      .where(eq(marketplacePurchaseRequestRequirements.requestId, requestId));
    const requirementIds = requirements.map((item) => item.id);
    let orderedByRequirement = new Map<string, number>();
    let receivedByRequirement = new Map<string, number>();
    if (requirementIds.length > 0) {
      const orderedRows = await executor.select({
        requirementId: purchaseOrderItems.marketplaceRequirementId,
        quantity: sql<number>`coalesce(sum(${purchaseOrderItems.orderedBaseQty}), 0)::int`,
      }).from(purchaseOrderItems)
        .where(inArray(purchaseOrderItems.marketplaceRequirementId, requirementIds))
        .groupBy(purchaseOrderItems.marketplaceRequirementId);
      orderedByRequirement = new Map(orderedRows.flatMap((row) => row.requirementId
        ? [[row.requirementId, Number(row.quantity)] as const]
        : []));
      const receivedRows = await executor.select({
        requirementId: purchaseOrderItems.marketplaceRequirementId,
        quantity: sql<number>`coalesce(sum(${pbfInvoiceItems.receivedBaseQty}), 0)::int`,
      }).from(pbfInvoiceItems)
        .innerJoin(purchaseOrderItems, eq(pbfInvoiceItems.purchaseOrderItemId, purchaseOrderItems.id))
        .innerJoin(pbfInvoices, and(
          eq(pbfInvoiceItems.invoiceId, pbfInvoices.id),
          eq(pbfInvoices.purchaseOrderId, purchaseOrderItems.purchaseOrderId),
        ))
        .where(inArray(purchaseOrderItems.marketplaceRequirementId, requirementIds))
        .groupBy(purchaseOrderItems.marketplaceRequirementId);
      receivedByRequirement = new Map(receivedRows.flatMap((row) => row.requirementId
        ? [[row.requirementId, Number(row.quantity)] as const]
        : []));
    }
    return {
      purchaseOrder: {
        purchaseOrderId,
        receiptStatus: complete ? 'COMPLETE' : anyReceived ? 'PARTIALLY_RECEIVED' : 'NOT_RECEIVED',
        items,
      },
      request: {
        requestId,
        requirements: requirements.map((item) => {
          const orderedBaseQty = orderedByRequirement.get(item.id) ?? 0;
          const receivedBaseQty = receivedByRequirement.get(item.id) ?? 0;
          return {
            medicineId: item.medicineId,
            baseUnit: item.baseUnit,
            requestedBaseQty: item.requestedBaseQty,
            orderedBaseQty,
            notOrderedBaseQty: Math.max(0, item.requestedBaseQty - orderedBaseQty),
            receivedBaseQty,
            awaitingReceiptBaseQty: Math.max(0, orderedBaseQty - receivedBaseQty),
          };
        }),
      },
    };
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
