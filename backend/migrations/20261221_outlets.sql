BEGIN;

CREATE TABLE IF NOT EXISTS public.pharmacies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.users(id),
  name varchar(120) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pharmacies_owner ON public.pharmacies(owner_id);

CREATE TABLE IF NOT EXISTS public.workspace_accounts (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  staff_pharmacy_id uuid REFERENCES public.pharmacies(id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_accounts_staff_pharmacy ON public.workspace_accounts(staff_pharmacy_id);

COMMIT;
