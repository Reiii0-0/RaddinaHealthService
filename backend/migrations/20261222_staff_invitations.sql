CREATE TABLE IF NOT EXISTS staff_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES users(id),
  email varchar(255) NOT NULL,
  full_name varchar(255) NOT NULL,
  role user_role NOT NULL,
  token_hash varchar(64) NOT NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_staff_invitations_staff_role CHECK (role IN ('PHARMACIST', 'CASHIER'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_invitations_token_hash
  ON staff_invitations (token_hash);

CREATE INDEX IF NOT EXISTS idx_staff_invitations_pharmacy_email
  ON staff_invitations (pharmacy_id, email);
