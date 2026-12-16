-- ============================================================================
-- MIGRATION 41: Bank-Grade Automated Batch Payments, Hashed Vouchers & Receipts
-- ============================================================================
-- Optional, modular, zero-bypass batch monetization & access verification:
--   1. Adds server-authoritative pricing & access_policy to public.batches.
--   2. Adds access_source, payment_order_id & expires_at to student_batch_enrollments.
--   3. Creates public.batch_vouchers (SHA-256 hashed codes + atomic redemption).
--   4. Creates public.batch_payment_orders (idempotent order ledger + GST + receipts).
--   5. Creates public.payment_ledger_events (replay-proof webhook/callback audit).
--   6. Locks down client writes via REVOKE + FORCE ROW LEVEL SECURITY.
-- ============================================================================

-- 1. Extend public.batches with authoritative pricing & access policy
ALTER TABLE public.batches
  ADD COLUMN IF NOT EXISTS price_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS tax_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS access_policy TEXT NOT NULL DEFAULT 'passcode',
  ADD COLUMN IF NOT EXISTS access_duration_days INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batches_price_paise_non_negative') THEN
    ALTER TABLE public.batches ADD CONSTRAINT batches_price_paise_non_negative CHECK (price_paise >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batches_tax_percent_bounds') THEN
    ALTER TABLE public.batches ADD CONSTRAINT batches_tax_percent_bounds CHECK (tax_percent >= 0 AND tax_percent <= 50);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batches_access_policy_valid') THEN
    ALTER TABLE public.batches ADD CONSTRAINT batches_access_policy_valid CHECK (access_policy IN ('free', 'passcode', 'paid', 'invite_only'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batches_access_duration_days_positive') THEN
    ALTER TABLE public.batches ADD CONSTRAINT batches_access_duration_days_positive CHECK (access_duration_days IS NULL OR access_duration_days > 0);
  END IF;
END $$;

-- Synchronize existing rows coherently without disrupting current passcode/free batches
UPDATE public.batches
SET access_policy = CASE
  WHEN COALESCE(price_paise, 0) > 0 THEN 'paid'
  WHEN is_free = true THEN 'free'
  ELSE 'passcode'
END
WHERE access_policy IS NULL OR (access_policy = 'passcode' AND is_free = true);

-- 2. Extend public.student_batch_enrollments with provenance & expiration
ALTER TABLE public.student_batch_enrollments
  ADD COLUMN IF NOT EXISTS access_source TEXT NOT NULL DEFAULT 'admin',
  ADD COLUMN IF NOT EXISTS payment_order_id UUID,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

-- 3. Superadmin Hashed Discount Vouchers & Fee Waivers
CREATE TABLE IF NOT EXISTS public.batch_vouchers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash TEXT NOT NULL UNIQUE,
  code_preview TEXT NOT NULL,
  description TEXT,
  batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'flat_paise', 'full_waiver')),
  discount_value BIGINT NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  min_order_paise BIGINT NOT NULL DEFAULT 0 CHECK (min_order_paise >= 0),
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_batch_vouchers_batch_active
  ON public.batch_vouchers (batch_id, is_active);

-- 4. Server-Authoritative Payment Orders & Official Receipts
CREATE TABLE IF NOT EXISTS public.batch_payment_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL,
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE RESTRICT,
  gateway TEXT NOT NULL CHECK (gateway IN ('razorpay', 'cashfree', 'stripe', 'voucher_waiver')),
  gateway_order_id TEXT UNIQUE,
  gateway_payment_id TEXT UNIQUE,
  subtotal_paise BIGINT NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  tax_paise BIGINT NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise BIGINT NOT NULL CHECK (total_paise >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  voucher_id UUID REFERENCES public.batch_vouchers(id) ON DELETE SET NULL,
  receipt_no TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'pending', 'verified', 'failed', 'refunded', 'disputed', 'cancelled')),
  verification_method TEXT,
  failure_reason TEXT,
  student_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  batch_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  verified_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_batch_payment_orders_student
  ON public.batch_payment_orders (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_batch_payment_orders_batch_status
  ON public.batch_payment_orders (batch_id, status);

-- 5. Immutable-Style Payment Webhook & Verification Audit Ledger
CREATE TABLE IF NOT EXISTS public.payment_ledger_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES public.batch_payment_orders(id) ON DELETE CASCADE,
  gateway TEXT NOT NULL,
  gateway_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  amount_paise BIGINT,
  currency TEXT,
  signature_valid BOOLEAN NOT NULL DEFAULT false,
  raw_payload_sha256 TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gateway, gateway_event_id)
);

CREATE INDEX IF NOT EXISTS idx_payment_ledger_events_order
  ON public.payment_ledger_events (order_id, created_at DESC);

-- 6. Atomic Voucher Redemption / Release RPCs (Concurrency & Double-Spend Safe)
CREATE OR REPLACE FUNCTION public.redeem_batch_voucher_atomic(p_voucher_id UUID)
RETURNS TABLE (
  id UUID,
  used_count INTEGER,
  max_uses INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.batch_vouchers v
  SET used_count = v.used_count + 1,
      updated_at = NOW()
  WHERE v.id = p_voucher_id
    AND v.is_active = true
    AND v.used_count < v.max_uses
    AND (v.expires_at IS NULL OR v.expires_at > NOW())
  RETURNING v.id, v.used_count, v.max_uses;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_batch_voucher_atomic(p_voucher_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.batch_vouchers
  SET used_count = GREATEST(0, used_count - 1),
      updated_at = NOW()
  WHERE id = p_voucher_id;
END;
$$;

-- 7. Strict Zero-Trust Row-Level Security & Least-Privilege Grants
ALTER TABLE public.batch_vouchers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_vouchers FORCE ROW LEVEL SECURITY;

ALTER TABLE public.batch_payment_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_payment_orders FORCE ROW LEVEL SECURITY;

ALTER TABLE public.payment_ledger_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_ledger_events FORCE ROW LEVEL SECURITY;

-- Block ALL client-side mutations (anon / authenticated / public cannot tamper with pricing, orders, vouchers, or enrollments)
REVOKE ALL ON public.batch_vouchers FROM anon, public, authenticated;
REVOKE ALL ON public.payment_ledger_events FROM anon, public, authenticated;
REVOKE ALL ON public.batch_payment_orders FROM anon, public, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.student_batch_enrollments FROM anon, public, authenticated;

-- Allow authenticated students to view ONLY their own payment orders (service_role bypasses RLS for server-side logic)
GRANT SELECT ON public.batch_payment_orders TO authenticated;

DROP POLICY IF EXISTS "Students view own payment orders" ON public.batch_payment_orders;
CREATE POLICY "Students view own payment orders"
  ON public.batch_payment_orders
  FOR SELECT
  TO authenticated
  USING (auth.uid()::text = student_id::text);

-- Lock atomic voucher RPC execution strictly to service_role
REVOKE ALL ON FUNCTION public.redeem_batch_voucher_atomic(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_batch_voucher_atomic(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_batch_voucher_atomic(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_batch_voucher_atomic(UUID) TO service_role;
