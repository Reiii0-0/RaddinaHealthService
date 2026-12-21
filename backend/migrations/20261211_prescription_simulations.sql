BEGIN;
CREATE TABLE IF NOT EXISTS prescription_simulations (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prescription_number varchar(64) NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, prescription_number)
);
COMMIT;
