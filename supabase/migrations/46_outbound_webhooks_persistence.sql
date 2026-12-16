-- ============================================================================
-- Migration 46: Persistent Outbound Webhook Endpoints
-- Stores SSRF-validated, HMAC-signed institutional webhook targets in Postgres
-- with AES-256-GCM encrypted signing secrets so registrations survive restarts.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.outbound_webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  hostname TEXT NOT NULL,
  events JSONB NOT NULL DEFAULT '[]'::jsonb,
  secret_encrypted TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outbound_webhook_endpoints_enabled
  ON public.outbound_webhook_endpoints (enabled, created_at DESC);

ALTER TABLE public.outbound_webhook_endpoints ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.outbound_webhook_endpoints FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.outbound_webhook_endpoints TO service_role;
