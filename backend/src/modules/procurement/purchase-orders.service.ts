import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { jakartaYear, JwtUserPayload } from '../../common';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import type { MarketplacePurchaseOrderEmailDeliveryDto } from '@shared/api-contracts';
import {
  medicines,
  marketplacePurchaseEmailAttempts,
  marketplacePurchaseRequestGroups,
  type MarketplacePurchaseRequestGroupRow,
  purchaseOrderItems,
  purchaseOrders,
  suppliers,
  users,
} from '../../db/operational.schema';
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
  marketplaceRequestId: string | null;
  emailDelivery: MarketplacePurchaseOrderEmailDeliveryDto | null;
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
    marketplaceRequirementId: string | null;
    offerVersionId: string | null;
    quantityPacks: number | null;
    packageLabel: string | null;
    unitsPerPack: number | null;
    pricePerPack: number | null;
  }>;
}

export interface MarketplacePurchaseOrderItemSnapshot {
  medicineId: string;
  marketplaceRequirementId: string;
  offerVersionId: string;
  quantityPacks: number;
  packageLabel: string;
  unitsPerPack: number;
  pricePerPack: number;
}

export interface MarketplacePurchaseOrderOptions {
  requestId: string;
  requestGroupId?: string | null;
  selectionSnapshot: NonNullable<MarketplacePurchaseRequestGroupRow['selectionSnapshot']>;
  itemSnapshots: MarketplacePurchaseOrderItemSnapshot[];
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
    marketplace?: MarketplacePurchaseOrderOptions,
  ): Promise<PurchaseOrderDetailDto> {
    const rawKey = dto.idempotencyKey?.trim();
    if (dto.idempotencyKey !== undefined && (!rawKey || rawKey.length > 256)) {
      throw new BadRequestException(
        'Penerbitan Surat Pesanan gagal karena kunci idempotensi kosong atau melebihi 256 karakter. Muat ulang draf pengadaan lalu kirim ulang pesanan.',
      );
    }
    const idempotencyKey = rawKey || null;
    const normalizedNotes = dto.notes?.trim() || null;

    if (marketplace && (
      !idempotencyKey ||
      marketplace.itemSnapshots.length !== dto.items.length ||
      marketplace.itemSnapshots.some((snapshot, index) =>
        snapshot.medicineId !== dto.items[index]?.medicineId ||
        snapshot.quantityPacks * snapshot.unitsPerPack !== dto.items[index]?.orderedBaseQty,
      )
    )) {
      throw new BadRequestException(
        'Penerbitan SP marketplace gagal karena kunci atau snapshot kemasan tidak cocok dengan baris pesanan. Muat ulang review dan ajukan kembali kelompok PBF tersebut.',
      );
    }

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
    if (!marketplace && new Set(medicineIds).size !== medicineIds.length) {
      throw new BadRequestException('Penerbitan SP gagal. Obat yang sama tercantum lebih dari sekali. Gabungkan jumlah pesanan dalam satu baris per obat.');
    }
    const existingMedicines = await this.db
      .select()
      .from(medicines)
      .where(and(inArray(medicines.id, [...new Set(medicineIds)]), eq(medicines.isActive, true)));

    if (existingMedicines.length !== new Set(medicineIds).size) {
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
              ...(marketplace ? {
                  marketplace: {
                    requestId: marketplace.requestId,
                    itemSnapshots: [...marketplace.itemSnapshots].sort((a, b) =>
                      a.offerVersionId.localeCompare(b.offerVersionId),
                    ),
                    selectionSnapshot: marketplace.selectionSnapshot,
                  },
                } : {}),
            }),
          )
          .digest('hex')
      : null;

    const currentYear = jakartaYear();
    const creationResult = await this.db.transaction(async (tx) => {
      let marketplaceGroupId: string | null = null;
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
            needsEmailReconcile: !marketplace && existingPo.status === 'ISSUED',
          };
        }
      }

      if (marketplace) {
        const [group] = await tx
          .select()
          .from(marketplacePurchaseRequestGroups)
          .where(and(
            eq(marketplacePurchaseRequestGroups.requestId, marketplace.requestId),
            eq(marketplacePurchaseRequestGroups.supplierId, dto.supplierId),
          ))
          .for('update');
        if (marketplace.requestGroupId && group?.id !== marketplace.requestGroupId) {
          throw new ConflictException(
            'Penerbitan SP marketplace gagal karena kelompok PBF berubah sejak review. Muat ulang Pesanan terbaru dan tinjau kembali pilihan yang belum terbit.',
          );
        }
        marketplaceGroupId = group?.id ?? null;
        if (group?.purchaseOrderId) {
          return { poId: group.purchaseOrderId, needsEmailReconcile: false };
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

      for (const [index, item] of dto.items.entries()) {
        const itemSnapshot = marketplace?.itemSnapshots[index];
        await tx.insert(purchaseOrderItems).values({
          purchaseOrderId: insertedPo.id,
          medicineId: item.medicineId,
          orderedBaseQty: item.orderedBaseQty,
          estimatedUnitCost: item.estimatedUnitCost?.trim() || null,
          marketplaceRequirementId: itemSnapshot?.marketplaceRequirementId ?? null,
          offerVersionId: itemSnapshot?.offerVersionId ?? null,
          quantityPacks: itemSnapshot?.quantityPacks ?? null,
          packageLabel: itemSnapshot?.packageLabel ?? null,
          unitsPerPack: itemSnapshot?.unitsPerPack ?? null,
          pricePerPack: itemSnapshot?.pricePerPack ?? null,
        });
      }

      if (marketplace) {
        if (marketplaceGroupId) {
          const [linked] = await tx.update(marketplacePurchaseRequestGroups).set({
            purchaseOrderId: insertedPo.id,
            issueStatus: 'ISSUED',
            issueCode: null,
            issueDetails: null,
            selectionSnapshot: marketplace.selectionSnapshot,
            updatedAt: new Date(),
          }).where(and(
            eq(marketplacePurchaseRequestGroups.id, marketplaceGroupId),
            eq(marketplacePurchaseRequestGroups.supplierId, dto.supplierId),
            isNull(marketplacePurchaseRequestGroups.purchaseOrderId),
          )).returning({ id: marketplacePurchaseRequestGroups.id });
          if (!linked) {
            throw new ConflictException(
              'Penerbitan SP marketplace gagal karena kelompok PBF berubah saat transaksi. Muat ulang Pesanan terbaru dan periksa status SP sebelum mengulang.',
            );
          }
        } else {
          await tx.insert(marketplacePurchaseRequestGroups).values({
            requestId: marketplace.requestId,
            supplierId: dto.supplierId,
            purchaseOrderId: insertedPo.id,
            issueStatus: 'ISSUED',
            selectionSnapshot: marketplace.selectionSnapshot,
          });
        }
      }

      return {
        poId: insertedPo.id,
        needsEmailReconcile: !marketplace,
      };
    });

    if (creationResult.needsEmailReconcile) {
      return this.resendPurchaseOrder(creationResult.poId);
    }

    return this.findOnePurchaseOrder(creationResult.poId);
  }

  async resendPurchaseOrder(id: string, idempotencyKey?: string): Promise<PurchaseOrderDetailDto> {
    this.assertPurchaseOrderId(id);
    const [marketplaceGroup] = await this.db
      .select({ id: marketplacePurchaseRequestGroups.id })
      .from(marketplacePurchaseRequestGroups)
      .where(eq(marketplacePurchaseRequestGroups.purchaseOrderId, id))
      .limit(1);
    if (marketplaceGroup) {
      if (!idempotencyKey?.trim() || idempotencyKey.length > 128) {
        throw new BadRequestException(
          'Kirim ulang email SP marketplace gagal karena Idempotency-Key wajib berisi 1 sampai 128 karakter. Muat ulang detail SP dan kirim ulang dengan kunci baru.',
        );
      }
      await this.sendMarketplacePurchaseOrderEmail(id, idempotencyKey, 'RETRY');
      return this.findOnePurchaseOrder(id);
    }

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

  async sendMarketplacePurchaseOrderEmail(
    id: string,
    idempotencyKey: string,
    mode: 'ISSUE' | 'RETRY',
  ): Promise<MarketplacePurchaseOrderEmailDeliveryDto> {
    this.assertPurchaseOrderId(id);
    const key = idempotencyKey.trim();
    if (!key || key.length > 128 || !/^[!-~]+$/u.test(key)) {
      throw new BadRequestException(
        'Pengiriman email marketplace gagal karena Idempotency-Key harus memuat 1 sampai 128 karakter cetak. Buat atau gunakan kembali kunci untuk percobaan email yang sama.',
      );
    }
    const requestHash = createHash('sha256').update(JSON.stringify({ purchaseOrderId: id })).digest('hex');
    const prepared = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'purchase-order-email:' + id}, 0))`);
      const [order] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
      if (!order) {
        throw new NotFoundException('Pengiriman email SP gagal karena surat pesanan tidak ditemukan. Buka Pesanan terbaru dan pilih SP yang tersimpan.');
      }
      const [group] = await tx.select({ id: marketplacePurchaseRequestGroups.id })
        .from(marketplacePurchaseRequestGroups)
        .where(eq(marketplacePurchaseRequestGroups.purchaseOrderId, id))
        .limit(1);
      if (!group) {
        throw new BadRequestException('Pengiriman email marketplace gagal karena SP tidak terhubung ke kebutuhan marketplace. Gunakan arsip SP manual untuk pesanan ini.');
      }

      const [existing] = await tx.select().from(marketplacePurchaseEmailAttempts).where(and(
        eq(marketplacePurchaseEmailAttempts.purchaseOrderId, id),
        eq(marketplacePurchaseEmailAttempts.idempotencyKey, key),
      )).limit(1).for('update');
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new ConflictException({
            errorCode: 'IDEMPOTENCY_KEY_CONFLICT',
            message: 'Kunci pengiriman email sudah dipakai untuk SP atau isi yang berbeda. Periksa status email SP lalu gunakan kunci baru bila pengiriman sebelumnya gagal pasti.',
          });
        }
        if (existing.status === 'IN_PROGRESS') {
          if (existing.leaseExpiresAt <= new Date()) {
            const [expired] = await tx.update(marketplacePurchaseEmailAttempts).set({
              status: 'DELIVERY_UNKNOWN',
              issueCode: 'SMTP_RESULT_UNKNOWN',
              completedAt: new Date(),
            }).where(and(
              eq(marketplacePurchaseEmailAttempts.id, existing.id),
              eq(marketplacePurchaseEmailAttempts.status, 'IN_PROGRESS'),
            )).returning();
            if (mode === 'RETRY') {
              return { replay: null, payload: null as PurchaseOrderEmailPayload | null, conflict: this.uncertainDeliveryConflict() };
            }
            return {
              replay: this.toEmailDelivery(expired?.status ?? 'DELIVERY_UNKNOWN', expired?.issueCode ?? 'SMTP_RESULT_UNKNOWN'),
              payload: null as PurchaseOrderEmailPayload | null,
            };
          }
          throw new ConflictException({
            errorCode: 'EMAIL_SEND_IN_PROGRESS',
            message: 'Pengiriman email SP masih berjalan. Tunggu hasil percobaan yang sama sebelum mengirim email lagi.',
          });
        }
        if (mode === 'RETRY' && existing.status === 'DELIVERY_UNKNOWN') {
          if (mode === 'RETRY') {
            return { replay: null, payload: null as PurchaseOrderEmailPayload | null, conflict: this.uncertainDeliveryConflict() };
          }
          return {
            replay: this.toEmailDelivery('DELIVERY_UNKNOWN', 'SMTP_RESULT_UNKNOWN'),
            payload: null as PurchaseOrderEmailPayload | null,
          };
        }
        return { replay: this.toEmailDelivery(existing.status, existing.issueCode), payload: null as PurchaseOrderEmailPayload | null };
      }

      const [latest] = await tx.select().from(marketplacePurchaseEmailAttempts)
        .where(eq(marketplacePurchaseEmailAttempts.purchaseOrderId, id))
        .orderBy(desc(marketplacePurchaseEmailAttempts.createdAt), desc(marketplacePurchaseEmailAttempts.id))
        .limit(1).for('update');
      if (latest?.status === 'IN_PROGRESS') {
        if (latest.leaseExpiresAt <= new Date()) {
          await tx.update(marketplacePurchaseEmailAttempts).set({
            status: 'DELIVERY_UNKNOWN',
            issueCode: 'SMTP_RESULT_UNKNOWN',
            completedAt: new Date(),
          }).where(and(
            eq(marketplacePurchaseEmailAttempts.id, latest.id),
            eq(marketplacePurchaseEmailAttempts.status, 'IN_PROGRESS'),
          ));
          throw this.uncertainDeliveryConflict();
        }
        throw new ConflictException({
          errorCode: 'EMAIL_SEND_IN_PROGRESS',
          message: 'Email SP masih dikirim menggunakan percobaan lain. Tunggu status terbaru sebelum memulai pengiriman baru.',
        });
      }
      if (latest?.status === 'DELIVERY_UNKNOWN') throw this.uncertainDeliveryConflict();
      if (mode === 'RETRY' && latest?.status === 'SENT') {
        throw new ConflictException({
          errorCode: 'EMAIL_ALREADY_SENT',
          message: 'Email SP sudah diterima server email. Periksa status terkini sebelum meminta pengiriman lain.',
        });
      }

      const [attempt] = await tx.insert(marketplacePurchaseEmailAttempts).values({
        purchaseOrderId: id,
        idempotencyKey: key,
        requestHash,
        status: 'IN_PROGRESS',
        leaseExpiresAt: new Date(Date.now() + 60_000),
      }).returning();
      const details = await this.findOnePurchaseOrder(id, tx);
      return {
        attemptId: attempt.id,
        replay: null,
        payload: this.toPurchaseOrderEmailPayload(details),
      };
    });

    if ('conflict' in prepared && prepared.conflict) throw prepared.conflict;
    if (prepared.replay) return prepared.replay;
    if (!prepared.payload || !('attemptId' in prepared)) {
      throw new Error('Marketplace email attempt did not return a persisted attempt.');
    }

    try {
      await this.mailService.sendPurchaseOrderEmail(prepared.payload);
    } catch (error) {
      const definitelyRejected = isDefiniteSmtpRejection(error);
      const delivery = definitelyRejected
        ? { status: 'FAILED' as const, issueCode: 'SMTP_REJECTED' }
        : { status: 'DELIVERY_UNKNOWN' as const, issueCode: 'SMTP_RESULT_UNKNOWN' };
      await this.db.update(marketplacePurchaseEmailAttempts).set({
        status: delivery.status,
        issueCode: delivery.issueCode,
        completedAt: new Date(),
      }).where(eq(marketplacePurchaseEmailAttempts.id, prepared.attemptId));
      this.logger.warn(`Marketplace SP ${id} email status ${delivery.status}; kode ${delivery.issueCode}.`);
      return this.toEmailDelivery(delivery.status, delivery.issueCode);
    }

    const sentAt = new Date();
    await this.db.transaction(async (tx) => {
      await tx.update(marketplacePurchaseEmailAttempts).set({
        status: 'SENT',
        issueCode: null,
        completedAt: sentAt,
      }).where(eq(marketplacePurchaseEmailAttempts.id, prepared.attemptId));
      await tx.update(purchaseOrders).set({ status: 'SENT_EMAIL', emailSentAt: sentAt }).where(eq(purchaseOrders.id, id));
    });
    return { status: 'SENT', issue: null };
  }

  private toPurchaseOrderEmailPayload(details: PurchaseOrderDetailDto): PurchaseOrderEmailPayload {
    return {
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
  }

  private toEmailDelivery(
    status: string,
    issueCode: string | null,
  ): MarketplacePurchaseOrderEmailDeliveryDto {
    const finalStatus = status === 'IN_PROGRESS' || status === 'SENDING'
      ? 'SENDING'
      : status === 'SENT' || status === 'FAILED' || status === 'DELIVERY_UNKNOWN'
        ? status
        : 'NOT_ATTEMPTED';
    return {
      status: finalStatus,
      issue: issueCode ? { code: issueCode, retryable: finalStatus === 'FAILED' } : null,
    };
  }

  private uncertainDeliveryConflict(): ConflictException {
    return new ConflictException({
      errorCode: 'EMAIL_DELIVERY_UNCERTAIN',
      message: 'Hasil pengiriman email belum dapat dipastikan. Periksa kotak keluar atau konfirmasi PBF sebelum mencoba tindakan lain; sistem menahan kirim ulang agar email tidak ganda.',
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
      const marketplace = await this.findMarketplaceContext(this.db, row.po.id);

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
        marketplaceRequestId: marketplace.requestId,
        emailDelivery: marketplace.emailDelivery,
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
            marketplaceRequirementId: item.marketplaceRequirementId,
            offerVersionId: item.offerVersionId,
            quantityPacks: item.quantityPacks,
            packageLabel: item.packageLabel,
            unitsPerPack: item.unitsPerPack,
            pricePerPack: item.pricePerPack,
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
    const marketplace = await this.findMarketplaceContext(executor, row.po.id);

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
      marketplaceRequestId: marketplace.requestId,
      emailDelivery: marketplace.emailDelivery,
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
          marketplaceRequirementId: item.marketplaceRequirementId,
          offerVersionId: item.offerVersionId,
          quantityPacks: item.quantityPacks,
          packageLabel: item.packageLabel,
          unitsPerPack: item.unitsPerPack,
          pricePerPack: item.pricePerPack,
        }),
      ),
    };
  }

  private async findMarketplaceContext(
    executor: DrizzleDB | Parameters<Parameters<DrizzleDB['transaction']>[0]>[0],
    purchaseOrderId: string,
  ): Promise<{ requestId: string | null; emailDelivery: MarketplacePurchaseOrderEmailDeliveryDto | null }> {
    const [group] = await executor.select({ requestId: marketplacePurchaseRequestGroups.requestId })
      .from(marketplacePurchaseRequestGroups)
      .where(eq(marketplacePurchaseRequestGroups.purchaseOrderId, purchaseOrderId))
      .limit(1);
    if (!group) return { requestId: null, emailDelivery: null };

    let [latest] = await executor.select().from(marketplacePurchaseEmailAttempts)
      .where(eq(marketplacePurchaseEmailAttempts.purchaseOrderId, purchaseOrderId))
      .orderBy(desc(marketplacePurchaseEmailAttempts.createdAt), desc(marketplacePurchaseEmailAttempts.id))
      .limit(1);
    if (latest?.status === 'IN_PROGRESS' && latest.leaseExpiresAt <= new Date()) {
      const [expired] = await executor.update(marketplacePurchaseEmailAttempts).set({
        status: 'DELIVERY_UNKNOWN',
        issueCode: 'SMTP_RESULT_UNKNOWN',
        completedAt: new Date(),
      }).where(and(
        eq(marketplacePurchaseEmailAttempts.id, latest.id),
        eq(marketplacePurchaseEmailAttempts.status, 'IN_PROGRESS'),
        lte(marketplacePurchaseEmailAttempts.leaseExpiresAt, new Date()),
      )).returning();
      if (expired) {
        latest = expired;
      } else {
        // Another request may have completed this email between the read and
        // the conditional expiry update. Return the persisted final state.
        [latest] = await executor.select().from(marketplacePurchaseEmailAttempts)
          .where(eq(marketplacePurchaseEmailAttempts.purchaseOrderId, purchaseOrderId))
          .orderBy(desc(marketplacePurchaseEmailAttempts.createdAt), desc(marketplacePurchaseEmailAttempts.id))
          .limit(1);
      }
    }
    return {
      requestId: group.requestId,
      emailDelivery: this.toEmailDelivery(latest?.status ?? 'NOT_ATTEMPTED', latest?.issueCode ?? null),
    };
  }
}

function isDefiniteSmtpRejection(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('responseCode' in error)) return false;
  const responseCode = (error as { responseCode?: unknown }).responseCode;
  return typeof responseCode === 'number' && responseCode >= 400 && responseCode <= 599;
}
