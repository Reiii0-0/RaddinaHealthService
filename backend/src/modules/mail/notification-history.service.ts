import { Injectable, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, isNull, or, sql } from 'drizzle-orm';
import type { ActiveAlertDto } from '@shared/api-contracts';
import type { NotificationHistoryResponseDto } from '@shared/notification-history';
import { db } from '../../db';
import { notificationHistory } from '../../db/notification-history.schema';

const HISTORY_LIMIT = 50;

function scopeCondition(userId: string, outletId: string | null) {
  return and(
    eq(notificationHistory.userId, userId),
    outletId ? eq(notificationHistory.outletId, outletId) : isNull(notificationHistory.outletId),
  );
}

@Injectable()
export class NotificationHistoryService {
  async reconcile(userId: string, outletId: string | null, alerts: ActiveAlertDto[]): Promise<void> {
    const lockKey = `${userId}:${outletId ?? 'legacy'}`;
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
      const scope = scopeCondition(userId, outletId);
      const openRows = await tx
        .select()
        .from(notificationHistory)
        .where(and(scope, isNull(notificationHistory.resolvedAt)));
      const byType = new Map(openRows.map((row) => [row.alertType, row]));
      const currentTypes = new Set(alerts.map((alert) => alert.type));
      const now = new Date();

      for (const row of openRows) {
        if (!currentTypes.has(row.alertType as ActiveAlertDto['type'])) {
          await tx
            .update(notificationHistory)
            .set({ resolvedAt: now, updatedAt: now })
            .where(eq(notificationHistory.id, row.id));
        }
      }

      for (const alert of alerts) {
        const existing = byType.get(alert.type);
        const values = {
          severity: alert.severity,
          title: alert.title,
          detail: alert.detail,
          affectedCount: alert.affectedCount,
          href: alert.href,
          updatedAt: now,
        };
        if (existing) {
          await tx
            .update(notificationHistory)
            .set(values)
            .where(eq(notificationHistory.id, existing.id));
        } else {
          await tx.insert(notificationHistory).values({
            userId,
            outletId,
            alertType: alert.type,
            ...values,
          });
        }
      }
    });
  }

  async list(userId: string, outletId: string | null): Promise<NotificationHistoryResponseDto> {
    const scope = scopeCondition(userId, outletId);
    const [rows, unreadRows] = await Promise.all([
      db
        .select()
        .from(notificationHistory)
        .where(scope)
        .orderBy(desc(notificationHistory.createdAt))
        .limit(HISTORY_LIMIT),
      db
        .select({ value: count() })
        .from(notificationHistory)
        .where(and(scope, isNull(notificationHistory.readAt))),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        type: row.alertType as NotificationHistoryResponseDto['items'][number]['type'],
        severity: row.severity as 'urgent' | 'warning',
        title: row.title,
        detail: row.detail,
        affectedCount: row.affectedCount,
        href: row.href,
        occurredAt: row.createdAt.toISOString(),
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        readAt: row.readAt?.toISOString() ?? null,
      })),
      unreadCount: Number(unreadRows[0]?.value ?? 0),
      limit: HISTORY_LIMIT,
    };
  }

  async markRead(userId: string, outletId: string | null, id: string): Promise<{ id: string; readAt: string }> {
    const scope = scopeCondition(userId, outletId);
    const [updated] = await db
      .update(notificationHistory)
      .set({ readAt: new Date(), updatedAt: new Date() })
      .where(and(scope, eq(notificationHistory.id, id), isNull(notificationHistory.readAt)))
      .returning({ id: notificationHistory.id, readAt: notificationHistory.readAt });

    if (updated?.readAt) return { id: updated.id, readAt: updated.readAt.toISOString() };

    const [existing] = await db
      .select({ id: notificationHistory.id, readAt: notificationHistory.readAt })
      .from(notificationHistory)
      .where(and(scope, eq(notificationHistory.id, id)))
      .limit(1);
    if (!existing) throw new NotFoundException('Riwayat peringatan tidak ditemukan untuk akun dan apotek aktif ini. Periksa pilihan apotek lalu muat ulang riwayat.');
    return { id: existing.id, readAt: existing.readAt?.toISOString() ?? new Date().toISOString() };
  }
}
