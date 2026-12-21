import { pgTable, primaryKey, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './schema';

export const prescriptionSimulations = pgTable('prescription_simulations', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  prescriptionNumber: varchar('prescription_number', { length: 64 }).notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.userId, table.prescriptionNumber] })]);
