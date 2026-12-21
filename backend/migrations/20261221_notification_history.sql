BEGIN;

CREATE TABLE IF NOT EXISTS public.notification_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  outlet_id uuid REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  alert_type varchar(32) NOT NULL CHECK (alert_type IN ('OUT_OF_STOCK', 'LOW_STOCK', 'NEAR_EXPIRY', 'UNPAID_INVOICE', 'SIPA_EXPIRY')),
  severity varchar(16) NOT NULL CHECK (severity IN ('urgent', 'warning')),
  title varchar(180) NOT NULL,
  detail text NOT NULL,
  affected_count integer NOT NULL CHECK (affected_count >= 0),
  href varchar(300) NOT NULL,
  read_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_history_open_scope
  ON public.notification_history (
    user_id,
    coalesce(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid),
    alert_type
  )
  WHERE resolved_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notification_history_scope_created
  ON public.notification_history (user_id, outlet_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notification_history_scope_unread
  ON public.notification_history (user_id, outlet_id, read_at)
  WHERE read_at IS NULL;

COMMIT;
