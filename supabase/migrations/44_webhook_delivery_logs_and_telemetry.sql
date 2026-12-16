-- ============================================================================
-- MIGRATION 44: Raw Webhook Delivery Ledger & Idempotency Replay Persistence
-- ============================================================================
-- Complements Migration 41 (payment_ledger_events) by storing every incoming
-- webhook attempt (including rejected signatures, malformed JSON, amount
-- mismatches, unmatched orders, and idempotent duplicate replay deliveries)
-- alongside redacted headers and sanitized payload snapshots for Super-Admin
-- real-time forensic inspection.
-- ============================================================================

ALTER TABLE public.payment_ledger_events
  ADD COLUMN IF NOT EXISTS replay_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_replayed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.payment_webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ledger_event_id UUID REFERENCES public.payment_ledger_events(id) ON DELETE SET NULL,
  order_id UUID REFERENCES public.batch_payment_orders(id) ON DELETE SET NULL,
  gateway TEXT NOT NULL,
  gateway_event_id TEXT,
  event_type TEXT,
  delivery_outcome TEXT NOT NULL CHECK (
    delivery_outcome IN (
      'verified',
      'processed',
      'duplicate_replay',
      'signature_failed',
      'malformed_json',
      'amount_mismatch',
      'unmatched_order',
      'revoked',
      'failed_order',
      'ignored',
      'error'
    )
  ),
  is_duplicate_replay BOOLEAN NOT NULL DEFAULT false,
  http_status INTEGER NOT NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT false,
  amount_paise BIGINT,
  currency TEXT,
  raw_payload_sha256 TEXT NOT NULL,
  raw_payload_redacted JSONB,
  headers_redacted JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_ip TEXT,
  error_reason TEXT,
  processing_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_deliveries_created
  ON public.payment_webhook_deliveries (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_deliveries_gw_outcome
  ON public.payment_webhook_deliveries (gateway, delivery_outcome, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_deliveries_event_id
  ON public.payment_webhook_deliveries (gateway, gateway_event_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_deliveries_replays
  ON public.payment_webhook_deliveries (is_duplicate_replay, created_at DESC)
  WHERE is_duplicate_replay = true;

ALTER TABLE public.payment_webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_deliveries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_webhook_deliveries FROM anon, public, authenticated;

-- Atomic helper to record a duplicate replay timestamp & count on payment_ledger_events
CREATE OR REPLACE FUNCTION public.increment_payment_ledger_replay(
  p_gateway TEXT,
  p_gateway_event_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.payment_ledger_events
  SET replay_count = COALESCE(replay_count, 0) + 1,
      last_replayed_at = NOW()
  WHERE gateway = p_gateway
    AND gateway_event_id = p_gateway_event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_payment_ledger_replay(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_payment_ledger_replay(TEXT, TEXT) TO service_role;
