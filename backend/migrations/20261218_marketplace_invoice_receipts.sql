BEGIN;

ALTER TABLE pbf_invoices
  ADD COLUMN IF NOT EXISTS purchase_order_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pbf_invoices_purchase_order_id_purchase_orders_id_fk'
      AND conrelid = 'pbf_invoices'::regclass
  ) THEN
    ALTER TABLE pbf_invoices
      ADD CONSTRAINT pbf_invoices_purchase_order_id_purchase_orders_id_fk
      FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT;
  END IF;
END $$;

ALTER TABLE pbf_invoice_items
  ADD COLUMN IF NOT EXISTS purchase_order_item_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pbf_invoice_items_purchase_order_item_id_purchase_order_items_id_fk'
      AND conrelid = 'pbf_invoice_items'::regclass
  ) THEN
    ALTER TABLE pbf_invoice_items
      ADD CONSTRAINT pbf_invoice_items_purchase_order_item_id_purchase_order_items_id_fk
      FOREIGN KEY (purchase_order_item_id) REFERENCES purchase_order_items(id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS invoice_receipt_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL REFERENCES pbf_invoices(id) ON DELETE RESTRICT,
  progress_at_posting jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_invoice_receipt_attempt_hash_format
    CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT chk_invoice_receipt_attempt_key_nonempty
    CHECK (length(trim(idempotency_key)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_receipt_attempt_idempotency_key
  ON invoice_receipt_attempts(idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_receipt_attempt_invoice
  ON invoice_receipt_attempts(invoice_id);

CREATE INDEX IF NOT EXISTS idx_invoice_receipt_attempt_purchase_order
  ON invoice_receipt_attempts(purchase_order_id, created_at);

COMMIT;
