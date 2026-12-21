import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { and, asc, count, eq, gt, sql } from 'drizzle-orm';
import {
  ActiveAlertDto,
  ActiveAlertsResponseDto,
  BatchExpiryStatus,
  BatchStockItemDto,
  API_ROUTES,
} from '@shared/api-contracts';
import { CurrentUser, JwtAuthGuard, JwtUserPayload, Roles, RolesGuard, SQL_JAKARTA_TODAY } from '../../common';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import {
  medicineBatches,
  medicines,
  pbfInvoices,
  suppliers,
  users,
} from '../../db/schema';
import { MailService } from './mail.service';
import { NotificationHistoryService } from './notification-history.service';
import type { NotificationHistoryResponseDto } from '@shared/notification-history';
import type { Request } from 'express';

export interface NearExpiryDigestResponse {
  message: string;
  recipientEmail: string;
  batchCount: number;
  batches: BatchStockItemDto[];
}

@Controller(API_ROUTES.NOTIFICATIONS.ACTIVE)
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    private readonly mailService: MailService,
    private readonly notificationHistory: NotificationHistoryService,
  ) {}

  /**
   * Reads current alerts from operational records and reconciles their
   * occurrences into the user's history. `activeCount` counts alert groups.
   */
  @Get()
  async getActiveAlerts(
    @CurrentUser() user: JwtUserPayload,
    @Req() request: Request & { activeOutletId?: string },
  ): Promise<ActiveAlertsResponseDto> {
    const activeStock = sql`(SELECT coalesce(sum(mb.current_stock), 0) FROM medicine_batches mb WHERE mb.medicine_id = ${medicines.id} AND mb.expiry_date > ${SQL_JAKARTA_TODAY})`;

    const [lowStockRows, outOfStockRows, nearExpiryRows] = await Promise.all([
      this.db
        .select({ affectedCount: count() })
        .from(medicines)
        .where(
          and(
            eq(medicines.isActive, true),
            sql`${activeStock} > 0 AND ${activeStock} <= ${medicines.minStockBaseUnit}`,
          ),
        ),
      this.db
        .select({ affectedCount: count() })
        .from(medicines)
        .where(and(eq(medicines.isActive, true), sql`${activeStock} = 0`)),
      this.db
        .select({ affectedCount: count() })
        .from(medicineBatches)
        .innerJoin(medicines, eq(medicineBatches.medicineId, medicines.id))
        .where(
          and(
            eq(medicines.isActive, true),
            gt(medicineBatches.currentStock, 0),
            sql`(${medicineBatches.expiryDate}::date - ${SQL_JAKARTA_TODAY})::int BETWEEN 1 AND 90`,
          ),
        ),
    ]);

    const items: ActiveAlertDto[] = [];
    const lowStockCount = Number(lowStockRows[0]?.affectedCount ?? 0);
    const outOfStockCount = Number(outOfStockRows[0]?.affectedCount ?? 0);
    const nearExpiryCount = Number(nearExpiryRows[0]?.affectedCount ?? 0);

    if (outOfStockCount > 0) {
      items.push({
        id: 'out-of-stock',
        type: 'OUT_OF_STOCK',
        severity: 'urgent',
        title: 'Obat kehabisan stok',
        detail: `${outOfStockCount} obat aktif tidak memiliki stok layak jual.`,
        affectedCount: outOfStockCount,
        href: '/medicines?stockStatus=EMPTY',
      });
    }
    if (lowStockCount > 0) {
      items.push({
        id: 'low-stock',
        type: 'LOW_STOCK',
        severity: 'warning',
        title: 'Stok obat menipis',
        detail: `${lowStockCount} obat aktif berada pada atau di bawah batas stok minimum.`,
        affectedCount: lowStockCount,
        href: '/medicines?stockStatus=LOW',
      });
    }
    if (nearExpiryCount > 0) {
      items.push({
        id: 'near-expiry',
        type: 'NEAR_EXPIRY',
        severity: 'warning',
        title: 'Batch mendekati kedaluwarsa',
        detail: `${nearExpiryCount} batch berstok positif kedaluwarsa dalam 90 hari.`,
        affectedCount: nearExpiryCount,
        href: '/medicines?stockStatus=NEAR_ED',
      });
    }

    if (user.role === 'OWNER' || user.role === 'PHARMACIST') {
      const [unpaidRows, overdueRows] = await Promise.all([
        this.db
          .select({ affectedCount: count() })
          .from(pbfInvoices)
          .where(eq(pbfInvoices.paymentStatus, 'UNPAID')),
        this.db
          .select({ affectedCount: count() })
          .from(pbfInvoices)
          .where(
            and(
              eq(pbfInvoices.paymentStatus, 'UNPAID'),
              sql`${pbfInvoices.dueDate} < ${SQL_JAKARTA_TODAY}`,
            ),
          ),
      ]);
      const unpaidCount = Number(unpaidRows[0]?.affectedCount ?? 0);
      const overdueCount = Number(overdueRows[0]?.affectedCount ?? 0);

      if (unpaidCount > 0) {
        items.push({
          id: 'unpaid-invoice',
          type: 'UNPAID_INVOICE',
          severity: overdueCount > 0 ? 'urgent' : 'warning',
          title: overdueCount > 0 ? 'Tagihan jatuh tempo' : 'Tagihan belum dibayar',
          detail:
            overdueCount > 0
              ? `${overdueCount} dari ${unpaidCount} faktur belum dibayar telah melewati jatuh tempo.`
              : `${unpaidCount} faktur pemasok menunggu pembayaran.`,
          affectedCount: unpaidCount,
          href: '/invoices?paymentStatus=UNPAID',
        });
      }
    }

    if (user.role === 'OWNER') {
      const [expiredRows, upcomingRows] = await Promise.all([
        this.db
          .select({ affectedCount: count() })
          .from(users)
          .where(
            and(
              eq(users.isActive, true),
              eq(users.role, 'PHARMACIST'),
              sql`${users.sipaExpiryDate} IS NOT NULL AND ${users.sipaExpiryDate} < ${SQL_JAKARTA_TODAY}`,
            ),
          ),
        this.db
          .select({ affectedCount: count() })
          .from(users)
          .where(
            and(
              eq(users.isActive, true),
              eq(users.role, 'PHARMACIST'),
              sql`${users.sipaExpiryDate} BETWEEN ${SQL_JAKARTA_TODAY} AND ${SQL_JAKARTA_TODAY} + 30`,
            ),
          ),
      ]);
      const expiredCount = Number(expiredRows[0]?.affectedCount ?? 0);
      const upcomingCount = Number(upcomingRows[0]?.affectedCount ?? 0);
      const sipaCount = expiredCount + upcomingCount;

      if (sipaCount > 0) {
        items.push({
          id: 'sipa-expiry',
          type: 'SIPA_EXPIRY',
          severity: expiredCount > 0 ? 'urgent' : 'warning',
          title: expiredCount > 0 ? 'SIPA apoteker kedaluwarsa' : 'SIPA segera kedaluwarsa',
          detail:
            expiredCount > 0
              ? `${expiredCount} SIPA sudah kedaluwarsa${upcomingCount > 0 ? `; ${upcomingCount} lainnya habis dalam 30 hari` : ''}.`
              : `${upcomingCount} SIPA apoteker habis dalam 30 hari.`,
          affectedCount: sipaCount,
          href: '/users',
        });
      }
    }

    await this.notificationHistory.reconcile(user.id, request.activeOutletId ?? null, items);
    return { activeCount: items.length, items };
  }

  @Get('history')
  async getHistory(
    @CurrentUser() user: JwtUserPayload,
    @Req() request: Request & { activeOutletId?: string },
  ): Promise<NotificationHistoryResponseDto> {
    return this.notificationHistory.list(user.id, request.activeOutletId ?? null);
  }

  @Post('history/:id/read')
  @HttpCode(HttpStatus.OK)
  async markHistoryItemRead(
    @CurrentUser() user: JwtUserPayload,
    @Req() request: Request & { activeOutletId?: string },
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<{ id: string; readAt: string }> {
    return this.notificationHistory.markRead(user.id, request.activeOutletId ?? null, id);
  }

  @Post('near-expiry-digest')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'PHARMACIST')
  async triggerNearExpiryDigest(
    @CurrentUser() user: JwtUserPayload,
    @Query('recipient') recipient?: string,
  ): Promise<NearExpiryDigestResponse> {
    const targetEmail = recipient?.trim() || user.email;

    // Ambil seluruh batch aktif yang mendekati kedaluwarsa (1 sampai 90 hari ke depan)
    const rows = await this.db
      .select({
        batch: medicineBatches,
        medicineName: medicines.name,
        medicineSku: medicines.sku,
        baseUnit: medicines.baseUnit,
        supplierName: suppliers.name,
        daysUntilExpiry: sql<number>`(${medicineBatches.expiryDate}::date - ${SQL_JAKARTA_TODAY})::int`,
      })
      .from(medicineBatches)
      .innerJoin(medicines, eq(medicineBatches.medicineId, medicines.id))
      .innerJoin(suppliers, eq(medicineBatches.supplierId, suppliers.id))
      .where(
        and(
          gt(medicineBatches.currentStock, 0),
          sql`(${medicineBatches.expiryDate}::date - ${SQL_JAKARTA_TODAY})::int BETWEEN 1 AND 90`,
        ),
      )
      .orderBy(asc(medicineBatches.expiryDate), asc(medicineBatches.createdAt));

    const batches: BatchStockItemDto[] = rows.map(
      ({
        batch,
        medicineName,
        medicineSku,
        baseUnit,
        supplierName,
        daysUntilExpiry,
      }) => {
        const days = Number(daysUntilExpiry);
        const expiryStatus: BatchExpiryStatus =
          days <= 0 ? 'EXPIRED' : days <= 90 ? 'NEAR_EXPIRY' : 'ACTIVE';

        return {
          id: batch.id,
          medicineId: batch.medicineId,
          medicineName,
          medicineSku,
          baseUnit,
          supplierId: batch.supplierId,
          supplierName,
          batchNumber: batch.batchNumber,
          expiryDate: batch.expiryDate,
          daysUntilExpiry: days,
          expiryStatus,
          initialStock: batch.initialStock,
          currentStock: batch.currentStock,
          costPricePerBaseUnit: Number(batch.costPricePerBaseUnit).toFixed(4),
        };
      },
    );

    if (batches.length > 0) {
      await this.mailService.sendNearExpiryDigestEmail(targetEmail, batches);
    }

    return {
      message:
        batches.length > 0
          ? `Laporan ringkasan kedaluwarsa berhasil dikirim ke alamat email ${targetEmail}. Sebanyak ${batches.length} batch obat berstatus mendekati kedaluwarsa (< 90 hari) terdeteksi untuk diprioritaskan alokasi FEFO.`
          : `Pemeriksaan stok obat selesai. Tidak ditemukan batch obat yang mendekati kedaluwarsa (< 90 hari) pada sistem saat ini.`,
      recipientEmail: targetEmail,
      batchCount: batches.length,
      batches,
    };
  }
}
