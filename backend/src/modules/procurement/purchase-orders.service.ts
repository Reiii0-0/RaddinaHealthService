import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { jakartaYear, JwtUserPayload } from '../../common';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import {
  medicines,
  purchaseOrderItems,
  purchaseOrders,
  suppliers,
  users,
} from '../../db/schema';
import { MailService, PurchaseOrderEmailPayload } from '../mail/mail.service';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto';

export interface PurchaseOrderDetailDto {
  id: string;
  spNumber: string;
  supplierId: string;
  supplierName: string;
  supplierEmail: string;
  supplierAddress: string;
  supplierPhone: string;
  pharmacistId: string;
  pharmacistName: string;
  pharmacistSipaSnapshot: string;
  status: string;
  emailSentAt: string | null;
  notes: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    medicineId: string;
    medicineName: string;
    medicineSku: string;
    activeIngredient: string;
    baseUnit: string;
    orderedBaseQty: number;
    estimatedUnitCost: string | null;
  }>;
}

@Injectable()
export class PurchaseOrdersService {
  private readonly logger = new Logger(PurchaseOrdersService.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    private readonly mailService: MailService,
  ) {}

  /**
   * Menerbitkan Surat Pesanan Elektronik (SP-el) resmi apotek, memvalidasi SIPA Apoteker,
   * menyimpan entitas pesanan ke basis data, dan memicu pengiriman email ke PBF tujuan.
   */
  async createPurchaseOrder(
    dto: CreatePurchaseOrderDto,
    pharmacist: JwtUserPayload,
  ): Promise<PurchaseOrderDetailDto> {
    const rawKey = dto.idempotencyKey?.trim();
    if (dto.idempotencyKey !== undefined && (!rawKey || rawKey.length > 256)) {
      throw new BadRequestException(
        'Penerbitan Surat Pesanan gagal karena kunci idempotensi kosong atau melebihi 256 karakter. Muat ulang draf pengadaan lalu kirim ulang pesanan.',
      );
    }
    const idempotencyKey = rawKey || null;
    const normalizedNotes = dto.notes?.trim() || null;

    // 1. Validasi keberadaan dan status aktif pemasok PBF
    const supplierRows = await this.db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, dto.supplierId), eq(suppliers.isActive, true)))
      .limit(1);

    if (supplierRows.length === 0) {
      throw new NotFoundException(
        `Pencarian Pedagang Besar Farmasi gagal. Pemasok PBF dengan ID ${dto.supplierId} tidak ditemukan dalam database atau telah dinonaktifkan. Silakan pilih pemasok PBF aktif dari daftar rekanan resmi.`,
      );
    }

    // 2. Validasi kelayakan nomor SIPA apoteker pembuat
    const trimmedSipa = pharmacist.noSipa?.trim();
    if (!trimmedSipa) {
      throw new BadRequestException(
        `Penerbitan Surat Pesanan gagal divalidasi. Apoteker ${pharmacist.fullName} belum memiliki nomor SIPA yang tercatat pada profil akun. Sesuai regulasi kefarmasian, setiap SP-el wajib memuat nomor SIPA Apoteker Penanggung Jawab aktif.`,
      );
    }

    // 3. Validasi keberadaan obat yang dipesan
    const medicineIds = dto.items.map((i) => i.medicineId);
    if (new Set(medicineIds).size !== medicineIds.length) {
      throw new BadRequestException('Penerbitan SP gagal. Obat yang sama tercantum lebih dari sekali. Gabungkan jumlah pesanan dalam satu baris per obat.');
    }
    const existingMedicines = await this.db
      .select()
      .from(medicines)
      .where(and(inArray(medicines.id, medicineIds), eq(medicines.isActive, true)));

    if (existingMedicines.length !== medicineIds.length) {
      throw new NotFoundException(
        `Validasi daftar obat pesanan gagal. Terdapat satu atau lebih item obat yang tidak ditemukan dalam katalog master apotek. Silakan periksa kembali daftar item obat yang dipilih.`,
      );
    }

    const sortedItemsForHash = [...dto.items]
      .map((item) => ({
        medicineId: item.medicineId,
        orderedBaseQty: item.orderedBaseQty,
        estimatedUnitCost: item.estimatedUnitCost?.trim() || null,
      }))
      .sort((a, b) => a.medicineId.localeCompare(b.medicineId));

    const requestHash = idempotencyKey
      ? createHash('sha256')
          .update(
            JSON.stringify({
              pharmacistId: pharmacist.id,
              supplierId: dto.supplierId,
              notes: normalizedNotes,
              items: sortedItemsForHash,
            }),
          )
          .digest('hex')
      : null;

    const currentYear = jakartaYear();
    const creationResult = await this.db.transaction(async (tx) => {
      if (idempotencyKey) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${'purchase-order-idempotency:' + idempotencyKey}, 0))`,
        );
        const [existingPo] = await tx
          .select()
          .from(purchaseOrders)
          .where(eq(purchaseOrders.idempotencyKey, idempotencyKey))
          .limit(1);

        if (existingPo) {
          if (existingPo.requestHash !== requestHash) {
            throw new ConflictException(
              'Penerbitan Surat Pesanan ditolak karena kunci idempotensi telah dipakai untuk rincian pesanan atau apoteker yang berbeda. Periksa arsip Surat Pesanan lalu buat draf baru bila diperlukan.',
            );
          }
          return {
            poId: existingPo.id,
            needsEmailReconcile: existingPo.status === 'ISSUED',
          };
        }
      }

      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'purchase-order-number:' + currentYear}, 0))`);
      const [sequence] = await tx.select({
        next: sql<string>`(coalesce(max(substring(${purchaseOrders.spNumber} from '^SP-[0-9]{4}-([0-9]+)$')::bigint), 0) + 1)::text`,
      }).from(purchaseOrders).where(sql`${purchaseOrders.spNumber} like ${'SP-' + currentYear + '-%'}`);
      const spNumber = `SP-${currentYear}-${String(sequence.next).padStart(4, '0')}`;
      const [insertedPo] = await tx
        .insert(purchaseOrders)
        .values({
          spNumber,
          idempotencyKey,
          requestHash,
          supplierId: dto.supplierId,
          pharmacistId: pharmacist.id,
          pharmacistSipaSnapshot: trimmedSipa,
          status: 'ISSUED',
          notes: normalizedNotes,
        })
        .returning();

      for (const item of dto.items) {
        await tx.insert(purchaseOrderItems).values({
          purchaseOrderId: insertedPo.id,
          medicineId: item.medicineId,
          orderedBaseQty: item.orderedBaseQty,
          estimatedUnitCost: item.estimatedUnitCost?.trim() || null,
        });
      }

      return {
        poId: insertedPo.id,
        needsEmailReconcile: true,
      };
    });

    if (creationResult.needsEmailReconcile) {
      return this.resendPurchaseOrder(creationResult.poId);
    }

    return this.findOnePurchaseOrder(creationResult.poId);
  }

  async resendPurchaseOrder(id: string): Promise<PurchaseOrderDetailDto> {
    this.assertPurchaseOrderId(id);
    return this.db.transaction(async (tx) => {
      // Serialize retries across workers while preserving one immutable purchase order.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'purchase-order-email:' + id}, 0))`);
      const [locked] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
      if (!locked) {
        throw new NotFoundException('Pengiriman SP gagal. Surat pesanan tidak ditemukan. Pilih SP dari arsip pengadaan.');
      }
      const details = await this.findOnePurchaseOrder(id, tx);
      if (locked.status !== 'ISSUED') return details;
      const payload: PurchaseOrderEmailPayload = {
        ...details,
        items: details.items.map((item) => ({
          medicineId: item.medicineId,
          medicineName: item.medicineName,
          medicineSku: item.medicineSku,
          activeIngredient: item.activeIngredient,
          baseUnit: item.baseUnit,
          orderedBaseQty: item.orderedBaseQty,
          estimatedUnitCost: item.estimatedUnitCost,
        })),
      };
      try {
        await this.mailService.sendPurchaseOrderEmail(payload);
        const sentAt = new Date();
        await tx.update(purchaseOrders).set({ status: 'SENT_EMAIL', emailSentAt: sentAt }).where(eq(purchaseOrders.id, id));
        return { ...details, status: 'SENT_EMAIL', emailSentAt: sentAt.toISOString() };
      } catch (error) {
        this.logger.error(`SP ${details.spNumber} tetap berstatus ISSUED. Pengiriman SMTP gagal: ${error instanceof Error ? error.message : 'galat SMTP'}`);
        return details;
      }
    });
  }

  private assertPurchaseOrderId(id: string): void {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new NotFoundException('SP tidak ditemukan. ID surat pesanan tidak sah. Pilih SP dari arsip pengadaan.');
    }
  }

  /**
   * Mengambil daftar seluruh Surat Pesanan Elektronik yang terbit diurutkan dari yang terbaru.
   */
  async findAllPurchaseOrders(): Promise<PurchaseOrderDetailDto[]> {
    const poRows = await this.db
      .select({
        po: purchaseOrders,
        supplierName: suppliers.name,
        supplierEmail: suppliers.email,
        supplierAddress: suppliers.address,
        supplierPhone: suppliers.phone,
        pharmacistName: users.fullName,
      })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
      .innerJoin(users, eq(purchaseOrders.pharmacistId, users.id))
      .orderBy(desc(purchaseOrders.createdAt));

    const results: PurchaseOrderDetailDto[] = [];

    for (const row of poRows) {
      const items = await this.db
        .select({
          item: purchaseOrderItems,
          medicineName: medicines.name,
          medicineSku: medicines.sku,
          activeIngredient: medicines.activeIngredient,
          baseUnit: medicines.baseUnit,
        })
        .from(purchaseOrderItems)
        .innerJoin(medicines, eq(purchaseOrderItems.medicineId, medicines.id))
        .where(eq(purchaseOrderItems.purchaseOrderId, row.po.id));

      results.push({
        id: row.po.id,
        spNumber: row.po.spNumber,
        supplierId: row.po.supplierId,
        supplierName: row.supplierName,
        supplierEmail: row.supplierEmail,
        supplierAddress: row.supplierAddress,
        supplierPhone: row.supplierPhone,
        pharmacistId: row.po.pharmacistId,
        pharmacistName: row.pharmacistName,
        pharmacistSipaSnapshot: row.po.pharmacistSipaSnapshot,
        status: row.po.status,
        emailSentAt: row.po.emailSentAt?.toISOString() ?? null,
        notes: row.po.notes,
        createdAt: row.po.createdAt.toISOString(),
        items: items.map(
          ({
            item,
            medicineName,
            medicineSku,
            activeIngredient,
            baseUnit,
          }) => ({
            id: item.id,
            medicineId: item.medicineId,
            medicineName,
            medicineSku,
            activeIngredient,
            baseUnit,
            orderedBaseQty: item.orderedBaseQty,
            estimatedUnitCost: item.estimatedUnitCost
              ? Number(item.estimatedUnitCost).toFixed(4)
              : null,
          }),
        ),
      });
    }

    return results;
  }

  /**
   * Mengambil rincian satu Surat Pesanan Elektronik berdasarkan ID.
   */
  async findOnePurchaseOrder(
    id: string,
    executor: DrizzleDB | Parameters<Parameters<DrizzleDB['transaction']>[0]>[0] = this.db,
  ): Promise<PurchaseOrderDetailDto> {
    this.assertPurchaseOrderId(id);
    const poRows = await executor
      .select({
        po: purchaseOrders,
        supplierName: suppliers.name,
        supplierEmail: suppliers.email,
        supplierAddress: suppliers.address,
        supplierPhone: suppliers.phone,
        pharmacistName: users.fullName,
      })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
      .innerJoin(users, eq(purchaseOrders.pharmacistId, users.id))
      .where(eq(purchaseOrders.id, id))
      .limit(1);

    if (poRows.length === 0) {
      throw new NotFoundException(
        `Pencarian Surat Pesanan gagal. Surat Pesanan dengan ID ${id} tidak ditemukan pada catatan sistem apotek. Silakan periksa kembali daftar arsip pengadaan.`,
      );
    }

    const row = poRows[0];

    const items = await executor
      .select({
        item: purchaseOrderItems,
        medicineName: medicines.name,
        medicineSku: medicines.sku,
        activeIngredient: medicines.activeIngredient,
        baseUnit: medicines.baseUnit,
      })
      .from(purchaseOrderItems)
      .innerJoin(medicines, eq(purchaseOrderItems.medicineId, medicines.id))
      .where(eq(purchaseOrderItems.purchaseOrderId, row.po.id));

    return {
      id: row.po.id,
      spNumber: row.po.spNumber,
      supplierId: row.po.supplierId,
      supplierName: row.supplierName,
      supplierEmail: row.supplierEmail,
      supplierAddress: row.supplierAddress,
      supplierPhone: row.supplierPhone,
      pharmacistId: row.po.pharmacistId,
      pharmacistName: row.pharmacistName,
      pharmacistSipaSnapshot: row.po.pharmacistSipaSnapshot,
      status: row.po.status,
      emailSentAt: row.po.emailSentAt?.toISOString() ?? null,
      notes: row.po.notes,
      createdAt: row.po.createdAt.toISOString(),
      items: items.map(
        ({
          item,
          medicineName,
          medicineSku,
          activeIngredient,
          baseUnit,
        }) => ({
          id: item.id,
          medicineId: item.medicineId,
          medicineName,
          medicineSku,
          activeIngredient,
          baseUnit,
          orderedBaseQty: item.orderedBaseQty,
          estimatedUnitCost: item.estimatedUnitCost
            ? Number(item.estimatedUnitCost).toFixed(4)
            : null,
        }),
      ),
    };
  }
}
