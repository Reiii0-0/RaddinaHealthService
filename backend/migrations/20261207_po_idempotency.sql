BEGIN;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS idempotency_key varchar(256);
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS request_hash varchar(64);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_idempotency_key_unique
  ON purchase_orders (idempotency_key);
COMMIT;
