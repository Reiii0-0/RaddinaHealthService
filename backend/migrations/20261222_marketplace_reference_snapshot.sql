CREATE TABLE IF NOT EXISTS public.marketplace_reference_snapshot_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_key varchar(100) NOT NULL,
  source_row_id varchar(24) NOT NULL,
  source_page integer NOT NULL CHECK (source_page > 0),
  product_name_raw text NOT NULL,
  supplier_name_raw text NOT NULL,
  offer_price_raw text NOT NULL,
  reference_price_raw text NOT NULL,
  discount_raw text NOT NULL,
  package_display_raw text NOT NULL,
  availability_raw text NOT NULL,
  label_raw text NOT NULL,
  captured_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_marketplace_reference_snapshot_source
  ON public.marketplace_reference_snapshot_rows (snapshot_key, source_row_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_reference_snapshot_supplier
  ON public.marketplace_reference_snapshot_rows (snapshot_key, supplier_name_raw, source_page);
CREATE INDEX IF NOT EXISTS idx_marketplace_reference_snapshot_page
  ON public.marketplace_reference_snapshot_rows (snapshot_key, source_page, source_row_id);

DO $$
DECLARE
  outlet record;
BEGIN
  FOR outlet IN
    SELECT nspname FROM pg_namespace WHERE nspname ~ '^outlet_[0-9a-f]{32}$'
  LOOP
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I.marketplace_reference_snapshot_rows (LIKE public.marketplace_reference_snapshot_rows INCLUDING ALL)',
      outlet.nspname
    );
  END LOOP;
END $$;
