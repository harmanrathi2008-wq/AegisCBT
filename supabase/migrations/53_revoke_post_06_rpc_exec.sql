-- ============================================================================
-- Migration 53: Revoke Public/Anon/Authenticated EXECUTE on Post-06 SECURITY DEFINER RPCs
-- ============================================================================
-- Closes privilege drift where functions created after Migration 06 (which revoked
-- public schema function EXECUTE only for pre-existing functions) retained PostgreSQL's
-- default EXECUTE grant to PUBLIC / anon / authenticated.
-- Runs idempotently on both full and minimal schemas.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  fn_sig TEXT;
  rpc_signatures TEXT[] := ARRAY[
    'public.cleanup_expired_signaling()',
    'public.prune_stale_active_sessions()',
    'public.clean_expired_security_tokens()',
    'public.redeem_batch_voucher_atomic(uuid)',
    'public.release_batch_voucher_atomic(uuid)',
    'public.redeem_batch_voucher_for_student_atomic(uuid, uuid, uuid)',
    'public.mark_batch_voucher_redeemed_atomic(uuid)',
    'public.release_batch_voucher_for_order_atomic(uuid, uuid, uuid)',
    'public.increment_payment_ledger_replay(text, text)',
    'public.get_rls_audit_status()',
    'public.check_rate_limit(text, integer, integer)',
    'public.increment_persistent_otp_attempts(uuid)',
    'public.bulk_extend_exam_time(uuid, integer, text, text, text)',
    'public.claim_exam_session_jti(uuid, uuid, uuid, text, boolean)',
    'public.append_signed_audit_batch(jsonb)'
  ];
BEGIN
  FOREACH fn_sig IN ARRAY rpc_signatures LOOP
    IF to_regprocedure(fn_sig) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn_sig);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn_sig);
      END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;
