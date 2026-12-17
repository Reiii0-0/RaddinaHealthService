CREATE TABLE marketplace_purchase_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacist_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  origin varchar(16) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_marketplace_purchase_request_origin CHECK (origin IN ('DEFEKTA', 'MARKETPLACE'))
);

CREATE INDEX idx_marketplace_purchase_requests_created
  ON marketplace_purchase_requests(created_at);

CREATE TABLE marketplace_purchase_request_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES marketplace_purchase_requests(id) ON DELETE CASCADE,
  medicine_id uuid NOT NULL REFERENCES medicines(id) ON DELETE RESTRICT,
  base_unit varchar(32) NOT NULL,
  requested_base_qty integer NOT NULL,
  CONSTRAINT uq_marketplace_purchase_requirement_medicine UNIQUE (request_id, medicine_id),
  CONSTRAINT chk_marketplace_purchase_requirement_qty CHECK (requested_base_qty > 0)
);

CREATE TABLE marketplace_purchase_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash varchar(64) NOT NULL UNIQUE,
  pharmacist_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  request_id uuid REFERENCES marketplace_purchase_requests(id) ON DELETE RESTRICT,
  request_hash varchar(64) NOT NULL,
  snapshot jsonb NOT NULL,
  state varchar(16) NOT NULL DEFAULT 'PENDING',
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  CONSTRAINT chk_marketplace_purchase_review_state CHECK (state IN ('PENDING', 'CONFIRMED'))
);

CREATE INDEX idx_marketplace_purchase_reviews_request
  ON marketplace_purchase_reviews(request_id, created_at);

CREATE TABLE marketplace_purchase_issue_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES marketplace_purchase_requests(id) ON DELETE CASCADE,
  review_id uuid NOT NULL REFERENCES marketplace_purchase_reviews(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL UNIQUE,
  request_hash varchar(64) NOT NULL,
  state varchar(16) NOT NULL DEFAULT 'IN_PROGRESS',
  lease_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT uq_marketplace_issue_attempt_review UNIQUE (review_id),
  CONSTRAINT chk_marketplace_issue_attempt_state CHECK (state IN ('IN_PROGRESS', 'COMPLETED'))
);

CREATE INDEX idx_marketplace_issue_attempt_request
  ON marketplace_purchase_issue_attempts(request_id, created_at);

CREATE TABLE marketplace_purchase_request_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES marketplace_purchase_requests(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  purchase_order_id uuid REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  issue_status varchar(24) NOT NULL,
  issue_code varchar(64),
  issue_details jsonb,
  selection_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_marketplace_purchase_request_supplier UNIQUE (request_id, supplier_id),
  CONSTRAINT uq_marketplace_purchase_group_purchase_order UNIQUE (purchase_order_id),
  CONSTRAINT chk_marketplace_purchase_group_issue_status CHECK (
    issue_status IN ('ISSUING', 'ISSUED', 'REVIEW_REQUIRED', 'ISSUE_FAILED')
  ),
  CONSTRAINT chk_marketplace_purchase_group_issue_result CHECK (
    (issue_status = 'ISSUED' AND purchase_order_id IS NOT NULL AND issue_code IS NULL) OR
    (issue_status = 'ISSUING' AND purchase_order_id IS NULL AND issue_code IS NULL) OR
    (issue_status IN ('REVIEW_REQUIRED', 'ISSUE_FAILED') AND purchase_order_id IS NULL AND issue_code IS NOT NULL)
  )
);

CREATE INDEX idx_marketplace_purchase_groups_request
  ON marketplace_purchase_request_groups(request_id);

CREATE TABLE marketplace_purchase_email_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'IN_PROGRESS',
  issue_code varchar(64),
  lease_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT uq_marketplace_purchase_email_key UNIQUE (purchase_order_id, idempotency_key),
  CONSTRAINT chk_marketplace_purchase_email_status
    CHECK (status IN ('IN_PROGRESS', 'SENT', 'FAILED', 'DELIVERY_UNKNOWN'))
);

CREATE UNIQUE INDEX uq_marketplace_purchase_email_in_progress
  ON marketplace_purchase_email_attempts(purchase_order_id)
  WHERE status = 'IN_PROGRESS';

CREATE INDEX idx_marketplace_purchase_email_latest
  ON marketplace_purchase_email_attempts(purchase_order_id, created_at);

ALTER TABLE purchase_order_items
  ADD COLUMN marketplace_requirement_id uuid
    REFERENCES marketplace_purchase_request_requirements(id) ON DELETE RESTRICT,
  ADD COLUMN offer_version_id uuid
    REFERENCES supplier_offer_versions(id) ON DELETE RESTRICT,
  ADD COLUMN quantity_packs integer,
  ADD COLUMN package_label varchar(32),
  ADD COLUMN units_per_pack integer,
  ADD COLUMN price_per_pack integer,
  ADD CONSTRAINT chk_purchase_order_marketplace_snapshot CHECK (
    (marketplace_requirement_id IS NULL AND offer_version_id IS NULL AND
      quantity_packs IS NULL AND package_label IS NULL AND
      units_per_pack IS NULL AND price_per_pack IS NULL) OR
    (marketplace_requirement_id IS NOT NULL AND offer_version_id IS NOT NULL AND
      quantity_packs IS NOT NULL AND quantity_packs > 0 AND
      package_label IS NOT NULL AND units_per_pack IS NOT NULL AND units_per_pack > 0 AND
      price_per_pack IS NOT NULL AND price_per_pack >= 0)
  );
