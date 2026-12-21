import { index, integer, pgTable, timestamp, uuid, varchar, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { pharmacies } from './outlets.schema';
import { users } from './schema';

export const notificationHistory = pgTable(
  'notification_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    outletId: uuid('outlet_id').references(() => pharmacies.id, { onDelete: 'cascade' }),
    alertType: varchar('alert_type', { length: 32 }).notNull(),
    severity: varchar('severity', { length: 16 }).notNull(),
    title: varchar('title', { length: 180 }).notNull(),
    detail: text('detail').notNull(),
    affectedCount: integer('affected_count').notNull(),
    href: varchar('href', { length: 300 }).notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_notification_history_open_scope').on(
      table.userId,
      sql`coalesce(${table.outletId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      table.alertType,
    ).where(sql`${table.resolvedAt} IS NULL`),
    index('idx_notification_history_scope_created').on(table.userId, table.outletId, table.createdAt),
    index('idx_notification_history_scope_unread').on(table.userId, table.outletId, table.readAt),
  ],
);

export type NotificationHistoryRow = typeof notificationHistory.$inferSelect;
