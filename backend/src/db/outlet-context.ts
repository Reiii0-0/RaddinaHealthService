import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './operational.schema';

export const outletContext = new AsyncLocalStorage<string>();
const pools = new Map<string, { pool: Pool; database: ReturnType<typeof createDatabase> }>();

function createDatabase(pool: Pool) {
  return drizzle(pool, { schema });
}

export function outletSchemaName(outletId: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(outletId)) {
    throw new Error('ID apotek bukan UUID yang valid.');
  }
  return `outlet_${outletId.replaceAll('-', '')}`;
}

export function getOutletDatabase(outletId: string, connectionString: string) {
  let entry = pools.get(outletId);
  if (!entry) {
    const url = new URL(connectionString);
    url.searchParams.set('options', `-c search_path=${outletSchemaName(outletId)}`);
    const pool = new Pool({ connectionString: url.href, max: 3, idleTimeoutMillis: 5000, allowExitOnIdle: true });
    pool.on('error', (error: Error) => {
      console.error('Koneksi database apotek terputus.', error.name);
    });
    entry = { pool, database: createDatabase(pool) };
  } else {
    pools.delete(outletId);
  }
  pools.set(outletId, entry);
  if (pools.size > 32) {
    const oldest = pools.keys().next().value;
    const idle = oldest && pools.get(oldest);
    if (idle && idle.pool.idleCount === idle.pool.totalCount && idle.pool.waitingCount === 0) {
      pools.delete(oldest);
      void idle.pool.end();
    }
  }
  return entry.database;
}
