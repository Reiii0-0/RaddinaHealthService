BEGIN;
ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS idempotency_key varchar(256);
ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS request_hash varchar(64);
CREATE UNIQUE INDEX IF NOT EXISTS sales_transactions_idempotency_key_unique
  ON sales_transactions (idempotency_key);
COMMIT;
