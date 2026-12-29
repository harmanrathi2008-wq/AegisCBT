-- ============================================================================
-- Migration 58: Pin search_path on Legacy SECURITY DEFINER Functions &
--               Tighten admins.role CHECK Constraint
-- ============================================================================
-- 1. Sets `search_path = public, pg_temp` on all 9 legacy SECURITY DEFINER
--    functions from Migrations 20, 31, 41, 43, and 44.
-- 2. Drops dead 'proctor' role from public.admins CHECK constraint while
--    preserving 'super_admin', legacy 'superadmin' alias, and 'admin'
--    (until legacy 'admin' routes/tests are retired).
-- ============================================================================

DO $$
DECLARE
  has_non_standard_role BOOLEAN := false;
BEGIN
  -- 1. Pin search_path on legacy SECURITY DEFINER functions (exact signatures)
  IF to_regprocedure('public.cleanup_expired_signaling()') IS NOT NULL THEN
    ALTER FUNCTION public.cleanup_expired_signaling() SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.truncate_and_reset_signed_audit_logs()') IS NOT NULL THEN
    ALTER FUNCTION public.truncate_and_reset_signed_audit_logs() SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.batch_update_signed_audit_logs(jsonb)') IS NOT NULL THEN
    ALTER FUNCTION public.batch_update_signed_audit_logs(jsonb) SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.redeem_batch_voucher_atomic(uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.redeem_batch_voucher_atomic(uuid) SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.release_batch_voucher_atomic(uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.release_batch_voucher_atomic(uuid) SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.redeem_batch_voucher_for_student_atomic(uuid, uuid, uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.redeem_batch_voucher_for_student_atomic(uuid, uuid, uuid) SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.mark_batch_voucher_redeemed_atomic(uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.mark_batch_voucher_redeemed_atomic(uuid) SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.release_batch_voucher_for_order_atomic(uuid, uuid, uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.release_batch_voucher_for_order_atomic(uuid, uuid, uuid) SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.increment_payment_ledger_replay(text, text)') IS NOT NULL THEN
    ALTER FUNCTION public.increment_payment_ledger_replay(text, text) SET search_path = public, pg_temp;
  END IF;

  -- 2. Remove dead 'proctor' role from public.admins role constraint
  IF to_regclass('public.admins') IS NOT NULL THEN
    ALTER TABLE public.admins DROP CONSTRAINT IF EXISTS admins_role_check;
    SELECT EXISTS (
      SELECT 1 FROM public.admins
      WHERE role IS NOT NULL AND role NOT IN ('super_admin', 'superadmin', 'admin')
    ) INTO has_non_standard_role;

    IF has_non_standard_role THEN
      ALTER TABLE public.admins
        ADD CONSTRAINT admins_role_check
        CHECK (role IN ('super_admin', 'superadmin', 'admin')) NOT VALID;
    ELSE
      ALTER TABLE public.admins
        ADD CONSTRAINT admins_role_check
        CHECK (role IN ('super_admin', 'superadmin', 'admin'));
    END IF;
  END IF;
END $$;
