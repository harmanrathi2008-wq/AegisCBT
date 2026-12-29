-- ============================================================================
-- Migration 56: Restore Append-Only signed_audit_checkpoints & Revoke OTP Trigger
-- ============================================================================
-- Remediates AUDIT-L6-003:
--   1. Drops the blanket FOR ALL policy added on public.signed_audit_checkpoints
--      by Migration 49's table loop and restores strict INSERT + SELECT policies.
--   2. Re-affirms REVOKE UPDATE, DELETE, TRUNCATE on signed_audit_checkpoints.
--   3. Pins search_path and revokes PUBLIC/anon/authenticated EXECUTE on
--      public.clean_expired_persistent_otps().
-- ============================================================================

BEGIN;

DO $$
DECLARE
  pol record;
BEGIN
  IF to_regclass('public.signed_audit_checkpoints') IS NOT NULL THEN
    ALTER TABLE public.signed_audit_checkpoints ENABLE ROW LEVEL SECURITY;

    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'signed_audit_checkpoints'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.signed_audit_checkpoints', pol.policyname);
    END LOOP;

    REVOKE ALL ON TABLE public.signed_audit_checkpoints FROM PUBLIC, anon, authenticated;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.signed_audit_checkpoints FROM service_role;

    DROP POLICY IF EXISTS "Allow service role append-only insert on signed_audit_checkpoints" ON public.signed_audit_checkpoints;
    CREATE POLICY "Allow service role append-only insert on signed_audit_checkpoints"
      ON public.signed_audit_checkpoints
      FOR INSERT
      TO service_role
      WITH CHECK (true);

    DROP POLICY IF EXISTS "Allow service role read on signed_audit_checkpoints" ON public.signed_audit_checkpoints;
    CREATE POLICY "Allow service role read on signed_audit_checkpoints"
      ON public.signed_audit_checkpoints
      FOR SELECT
      TO service_role
      USING (true);
  END IF;

  IF to_regprocedure('public.clean_expired_persistent_otps()') IS NOT NULL THEN
    ALTER FUNCTION public.clean_expired_persistent_otps() SET search_path = public, pg_temp;
    REVOKE ALL ON FUNCTION public.clean_expired_persistent_otps() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

COMMIT;
