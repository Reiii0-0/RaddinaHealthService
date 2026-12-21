import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

export default defineConfig({
  schema: ['./src/db/operational.schema.ts', './src/db/medicine-kfa.schema.ts', './src/db/prescription-simulations.schema.ts', './src/db/outlets.schema.ts', './src/db/notification-history.schema.ts'],
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url:
      process.env.DATABASE_URL ||
      'postgresql://raddina:raddina_secret_password@localhost:5432/raddina_health_db',
  },
});
