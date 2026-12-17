BEGIN;

CREATE TABLE IF NOT EXISTS supplier_offer_publications (
  id uuid PRIMARY KEY,
  import_id uuid NOT NULL REFERENCES marketplace_offer_imports(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  published_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  result jsonb NOT NULL,
  published_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_supplier_offer_publication_import_key UNIQUE (import_id, idempotency_key),
  CONSTRAINT chk_supplier_offer_publication_key_nonempty CHECK (length(trim(idempotency_key)) > 0)
);

CREATE INDEX IF NOT EXISTS idx_supplier_offer_publications_import_published
  ON supplier_offer_publications (import_id, published_at);

CREATE TABLE IF NOT EXISTS supplier_offer_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publication_id uuid NOT NULL REFERENCES supplier_offer_publications(id) ON DELETE RESTRICT,
  import_id uuid NOT NULL REFERENCES marketplace_offer_imports(id) ON DELETE RESTRICT,
  import_row_id uuid NOT NULL REFERENCES marketplace_offer_import_rows(id) ON DELETE RESTRICT,
  publication_order bigserial NOT NULL,
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  supplier_product_id uuid NOT NULL REFERENCES supplier_products(id) ON DELETE RESTRICT,
  supplier_sku varchar(64) NOT NULL,
  product_name varchar(255) NOT NULL,
  medicine_id uuid NOT NULL REFERENCES medicines(id) ON DELETE RESTRICT,
  medicine_sku varchar(64) NOT NULL,
  medicine_name varchar(255) NOT NULL,
  package_label varchar(32) NOT NULL,
  units_per_pack integer NOT NULL CHECK (units_per_pack > 0),
  price_per_pack integer NOT NULL CHECK (price_per_pack >= 0),
  min_order_packs integer NOT NULL CHECK (min_order_packs > 0),
  available_packs integer CHECK (available_packs IS NULL OR available_packs >= 0),
  observed_at timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  estimated_delivery_days integer CHECK (estimated_delivery_days IS NULL OR estimated_delivery_days >= 0),
  catalog_unit_name varchar(32) NOT NULL,
  base_unit varchar(32) NOT NULL,
  multiplier_to_base integer NOT NULL CHECK (multiplier_to_base > 0),
  mapping_revision integer NOT NULL CHECK (mapping_revision > 0),
  mapping_confirmed_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  mapping_confirmed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_supplier_offer_version_import_row UNIQUE (import_row_id),
  CONSTRAINT uq_supplier_offer_version_publication_order UNIQUE (publication_order),
  CONSTRAINT chk_supplier_offer_version_validity CHECK (valid_until > observed_at),
  CONSTRAINT chk_supplier_offer_version_text_nonempty CHECK (
    length(trim(supplier_sku)) > 0 AND
    length(trim(product_name)) > 0 AND
    length(trim(package_label)) > 0 AND
    length(trim(medicine_sku)) > 0 AND
    length(trim(medicine_name)) > 0 AND
    length(trim(catalog_unit_name)) > 0 AND
    length(trim(base_unit)) > 0
  )
);

CREATE INDEX IF NOT EXISTS idx_supplier_offer_versions_product_latest
  ON supplier_offer_versions (supplier_product_id, observed_at DESC, publication_order DESC);

CREATE INDEX IF NOT EXISTS idx_supplier_offer_versions_medicine_product
  ON supplier_offer_versions (medicine_id, supplier_product_id);

COMMIT;
