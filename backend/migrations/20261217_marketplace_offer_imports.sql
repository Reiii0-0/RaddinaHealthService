BEGIN;

CREATE TABLE IF NOT EXISTS marketplace_offer_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  uploaded_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  file_name varchar(255) NOT NULL,
  file_sha256 varchar(64) NOT NULL,
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0),
  status varchar(32) NOT NULL DEFAULT 'PREVIEW_READY',
  total_rows integer NOT NULL CHECK (total_rows >= 0),
  valid_unmapped_rows integer NOT NULL CHECK (valid_unmapped_rows >= 0),
  invalid_rows integer NOT NULL CHECK (invalid_rows >= 0),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_marketplace_offer_import_supplier_hash UNIQUE (supplier_id, file_sha256)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_offer_import_uploaded_at
  ON marketplace_offer_imports (uploaded_at);

CREATE TABLE IF NOT EXISTS marketplace_offer_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES marketplace_offer_imports(id) ON DELETE CASCADE,
  source_line integer NOT NULL CHECK (source_line > 1),
  status varchar(32) NOT NULL,
  raw_cells jsonb NOT NULL,
  values jsonb,
  issues jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_marketplace_offer_import_row_source_line UNIQUE (import_id, source_line)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_offer_import_row_status
  ON marketplace_offer_import_rows (import_id, status);

COMMIT;
