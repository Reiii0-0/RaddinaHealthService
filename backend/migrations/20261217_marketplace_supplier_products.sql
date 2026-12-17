BEGIN;

CREATE TABLE IF NOT EXISTS supplier_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  supplier_sku varchar(64) NOT NULL,
  package_label varchar(32) NOT NULL,
  units_per_pack integer NOT NULL CHECK (units_per_pack > 0),
  observed_at timestamptz NOT NULL,
  medicine_id uuid NOT NULL REFERENCES medicines(id) ON DELETE RESTRICT,
  catalog_unit_name_key varchar(96) NOT NULL,
  base_unit varchar(32) NOT NULL,
  multiplier_to_base integer NOT NULL CHECK (multiplier_to_base > 0),
  mapping_revision integer NOT NULL CHECK (mapping_revision > 0),
  confirmed_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_supplier_product_supplier_sku UNIQUE (supplier_id, supplier_sku),
  CONSTRAINT chk_supplier_product_text_nonempty CHECK (
    length(trim(supplier_sku)) > 0 AND
    length(trim(package_label)) > 0 AND
    length(trim(catalog_unit_name_key)) > 0 AND
    length(trim(base_unit)) > 0
  )
);

CREATE INDEX IF NOT EXISTS idx_supplier_products_medicine_id
  ON supplier_products (medicine_id);

ALTER TABLE marketplace_offer_import_rows
  ADD COLUMN IF NOT EXISTS mapping_snapshot jsonb;

COMMIT;
