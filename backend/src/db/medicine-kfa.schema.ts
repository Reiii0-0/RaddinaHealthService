import { pgTable, primaryKey, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { medicines, users } from './schema';

export const medicineKfaLinks = pgTable('medicine_kfa_links', {
  medicineId: uuid('medicine_id').notNull().references(() => medicines.id, { onDelete: 'cascade' }),
  code: varchar('code', { length: 8 }).notNull(),
  mode: varchar('mode', { length: 7 }).notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull().defaultNow(),
  verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
}, table => [primaryKey({ columns: [table.medicineId, table.mode] })]);
