BEGIN;
DO $$ BEGIN
  CREATE TYPE expense_category AS ENUM ('RENT', 'UTILITIES', 'SALARY', 'SUPPLIES', 'TRANSPORT', 'MAINTENANCE', 'TAX', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
CREATE TABLE IF NOT EXISTS expense_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_date date NOT NULL,
  category expense_category NOT NULL,
  description varchar(255) NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  payment_method payment_method NOT NULL,
  recorded_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_expense_entries_date ON expense_entries (expense_date);
COMMIT;
