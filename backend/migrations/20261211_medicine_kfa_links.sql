CREATE TABLE IF NOT EXISTS medicine_kfa_links (
  medicine_id uuid NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  code varchar(8) NOT NULL,
  mode varchar(7) NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  verified_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (medicine_id, mode)
);
