-- ============================================================================
-- MIGRATION 43: Per-Student Voucher Limits, Redemption Ledger & Order Lock
-- ============================================================================
-- Hardens batch_vouchers and batch_payment_orders at the PostgreSQL layer:
--   1. Adds per_student_limit (default 1) to public.batch_vouchers.
--   2. Creates public.batch_voucher_redemptions to track reservations & redemptions per student.
--   3. Adds atomic concurrency-safe RPCs:
--      - redeem_batch_voucher_for_student_atomic
--      - mark_batch_voucher_redeemed_atomic
--      - release_batch_voucher_for_order_atomic
--   4. Enforces at most ONE active pending order per (student_id, batch_id) via partial unique index.
-- ============================================================================

ALTER TABLE public.batch_vouchers
  ADD COLUMN IF NOT EXISTS per_student_limit INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batch_vouchers_per_student_limit_bounds') THEN
    ALTER TABLE public.batch_vouchers
      ADD CONSTRAINT batch_vouchers_per_student_limit_bounds
      CHECK (per_student_limit >= 1 AND per_student_limit <= 100);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.batch_voucher_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_id UUID NOT NULL REFERENCES public.batch_vouchers(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  order_id UUID UNIQUE REFERENCES public.batch_payment_orders(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'redeemed', 'released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_batch_voucher_redemptions_lookup
  ON public.batch_voucher_redemptions (voucher_id, student_id, status);

ALTER TABLE public.batch_voucher_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_voucher_redemptions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.batch_voucher_redemptions FROM anon, public, authenticated;

-- Prevent concurrent in-flight duplicate checkouts for the same student & batch
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_pending_order_per_student_batch
  ON public.batch_payment_orders (student_id, batch_id)
  WHERE status IN ('created', 'pending');

-- Atomic per-student + global voucher reservation with row lock
CREATE OR REPLACE FUNCTION public.redeem_batch_voucher_for_student_atomic(
  p_voucher_id UUID,
  p_student_id UUID,
  p_order_id UUID DEFAULT NULL
)
RETURNS TABLE (
  redemption_id UUID,
  voucher_id UUID,
  used_count INTEGER,
  max_uses INTEGER,
  student_uses INTEGER,
  per_student_limit INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_row public.batch_vouchers%ROWTYPE;
  v_student_uses INTEGER;
  v_redemption_id UUID;
BEGIN
  SELECT * INTO v_row
  FROM public.batch_vouchers
  WHERE id = p_voucher_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF NOT v_row.is_active OR (v_row.expires_at IS NOT NULL AND v_row.expires_at <= NOW()) THEN
    RETURN;
  END IF;

  IF v_row.used_count >= v_row.max_uses THEN
    RETURN;
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_student_uses
  FROM public.batch_voucher_redemptions r
  WHERE r.voucher_id = p_voucher_id
    AND r.student_id = p_student_id
    AND r.status IN ('reserved', 'redeemed');

  IF v_student_uses >= COALESCE(v_row.per_student_limit, 1) THEN
    RETURN;
  END IF;

  UPDATE public.batch_vouchers
  SET used_count = used_count + 1,
      updated_at = NOW()
  WHERE id = p_voucher_id;

  INSERT INTO public.batch_voucher_redemptions (voucher_id, student_id, order_id, status)
  VALUES (p_voucher_id, p_student_id, p_order_id, 'reserved')
  RETURNING id INTO v_redemption_id;

  RETURN QUERY
  SELECT
    v_redemption_id,
    v_row.id,
    v_row.used_count + 1,
    v_row.max_uses,
    v_student_uses + 1,
    COALESCE(v_row.per_student_limit, 1);
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_batch_voucher_redeemed_atomic(p_order_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.batch_voucher_redemptions
  SET status = 'redeemed',
      updated_at = NOW()
  WHERE order_id = p_order_id
    AND status = 'reserved';
END;
$$;

CREATE OR REPLACE FUNCTION public.release_batch_voucher_for_order_atomic(
  p_voucher_id UUID,
  p_order_id UUID DEFAULT NULL,
  p_redemption_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_released_id UUID;
BEGIN
  IF p_redemption_id IS NOT NULL THEN
    UPDATE public.batch_voucher_redemptions
    SET status = 'released',
        updated_at = NOW()
    WHERE id = p_redemption_id
      AND status = 'reserved'
    RETURNING id INTO v_released_id;
  ELSIF p_order_id IS NOT NULL THEN
    UPDATE public.batch_voucher_redemptions
    SET status = 'released',
        updated_at = NOW()
    WHERE order_id = p_order_id
      AND status = 'reserved'
    RETURNING id INTO v_released_id;
  END IF;

  IF v_released_id IS NOT NULL OR (p_redemption_id IS NULL AND p_order_id IS NULL) THEN
    UPDATE public.batch_vouchers
    SET used_count = GREATEST(0, used_count - 1),
        updated_at = NOW()
    WHERE id = p_voucher_id;
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_batch_voucher_for_student_atomic(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_batch_voucher_redeemed_atomic(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_batch_voucher_for_order_atomic(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.redeem_batch_voucher_for_student_atomic(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_batch_voucher_redeemed_atomic(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_batch_voucher_for_order_atomic(UUID, UUID, UUID) TO service_role;
