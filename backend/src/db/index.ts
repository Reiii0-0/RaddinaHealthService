import { Global, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as dotenv from 'dotenv';
import * as schema from './operational.schema';
import { getOutletDatabase, outletContext } from './outlet-context';

dotenv.config();

if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL wajib diisi pada lingkungan produksi.');
}

export const DRIZZLE_DB = 'DRIZZLE_DB';
export type DrizzleDB = NodePgDatabase<typeof schema>;

const connectionString = process.env.DATABASE_URL ||
  'postgresql://raddina:raddina_secret_password@localhost:5432/raddina_health_db';

export const pgPool = new Pool({
  connectionString,
  max: 20,
});

export const db: DrizzleDB = drizzle(pgPool, { schema });

export function operationalDatabase(outletId: string) {
  return getOutletDatabase(outletId, connectionString);
}

const requestDatabase = new Proxy(db, {
  get(target, property) {
    const outletId = outletContext.getStore();
    const selected = outletId ? operationalDatabase(outletId) : target;
    const value: unknown = Reflect.get(selected, property);
    return typeof value === 'function' ? value.bind(selected) : value;
  },
});

@Global()
@Module({
  providers: [
    {
      provide: DRIZZLE_DB,
      useValue: requestDatabase,
    },
  ],
  exports: [DRIZZLE_DB],
})
export class DatabaseModule {}
