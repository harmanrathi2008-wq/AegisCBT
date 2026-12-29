-- Migration 51: AegisCBT security hardening and concurrency-safe OTP attempts.
-- This migration preserves the server-side service_role integration while removing
-- direct visitor and audit-table access from public client roles.

-- Pin every SECURITY DEFINER function in public/security to a schema-local path.
DO $$
DECLARE
  fn record;
  safe_path text;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS function_signature, n.nspname AS function_schema
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'security')
      AND p.prokind = 'f'
      AND p.prosecdef = true
  LOOP
    safe_path := CASE
      WHEN fn.function_schema = 'security' THEN 'security, public, pg_temp'
      ELSE 'public, pg_temp'
    END;
    EXECUTE format('ALTER FUNCTION %s SET search_path = %s', fn.function_signature, safe_path);
  END LOOP;
END $$;

-- active_visitor_sessions contains sensitive IP, route, and device telemetry.
-- Only server service_role and authenticated administrators may read it; browser
-- clients cannot write or enumerate other visitors' rows.
DO $$
DECLARE
  policy_row record;
BEGIN
  IF to_regclass('public.active_visitor_sessions') IS NOT NULL THEN
    ALTER TABLE public.active_visitor_sessions ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.active_visitor_sessions FROM PUBLIC, anon;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON TABLE public.active_visitor_sessions FROM authenticated;
    GRANT SELECT ON TABLE public.active_visitor_sessions TO authenticated;

    FOR policy_row IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'active_visitor_sessions'
    LOOP
      IF policy_row.policyname <> 'Service role full access on active_visitor_sessions' THEN
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.active_visitor_sessions', policy_row.policyname);
      END IF;
    END LOOP;
    EXECUTE 'CREATE POLICY "Aegis admin read active visitor sessions"
      ON public.active_visitor_sessions
      FOR SELECT TO authenticated
      USING (public.hrta_is_admin())';
  END IF;
END $$;

-- Locked proctor decisions cannot be downgraded by ordinary database roles.
CREATE OR REPLACE FUNCTION public.prevent_proctor_lock_downgrade()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  request_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('role', true), ''),
    ''
  );
BEGIN
  IF lower(COALESCE(OLD.status, '')) = 'locked'
     AND lower(COALESCE(NEW.status, '')) <> 'locked'
     AND request_role NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'A locked proctor decision cannot be downgraded by this role'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.proctor_locks') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_prevent_proctor_lock_downgrade ON public.proctor_locks';
    EXECUTE 'CREATE TRIGGER trg_prevent_proctor_lock_downgrade
      BEFORE UPDATE OF status ON public.proctor_locks
      FOR EACH ROW EXECUTE FUNCTION public.prevent_proctor_lock_downgrade()';
  END IF;
END $$;

-- Atomic row-locked failure accounting closes concurrent OTP attempt races.
DO $$
BEGIN
  IF to_regclass('public.persistent_otps') IS NOT NULL THEN
    ALTER TABLE public.persistent_otps
      ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.increment_persistent_otp_attempts(p_otp_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  next_attempt integer;
BEGIN
  UPDATE public.persistent_otps
     SET attempts = COALESCE(attempts, 0) + 1
   WHERE id = p_otp_id
     AND COALESCE(attempts, 0) < 5
   RETURNING attempts INTO next_attempt;

  IF next_attempt IS NULL THEN
    RETURN NULL;
  END IF;

  IF next_attempt >= 5 THEN
    DELETE FROM public.persistent_otps WHERE id = p_otp_id;
  END IF;
  RETURN next_attempt;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_persistent_otp_attempts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_persistent_otp_attempts(uuid) TO service_role;

-- Keep audit tables inaccessible to browser roles and remove duplicate or
-- permissive policies left by earlier migrations.
DO $$
DECLARE
  pol record;
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'audit_logs'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.audit_logs', pol.policyname);
    END LOOP;
    REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
    EXECUTE 'CREATE POLICY "Aegis service role full access audit logs"
      ON public.audit_logs FOR ALL TO service_role USING (true) WITH CHECK (true)';
  END IF;

  IF to_regclass('public.signed_audit_logs') IS NOT NULL THEN
    ALTER TABLE public.signed_audit_logs ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'signed_audit_logs'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.signed_audit_logs', pol.policyname);
    END LOOP;
    REVOKE ALL ON TABLE public.signed_audit_logs FROM PUBLIC, anon, authenticated;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.signed_audit_logs FROM service_role;
    EXECUTE 'CREATE POLICY "Aegis service role append signed audit logs"
      ON public.signed_audit_logs FOR INSERT TO service_role WITH CHECK (true)';
    EXECUTE 'DROP POLICY IF EXISTS "Aegis service role read signed audit logs" ON public.signed_audit_logs';
    EXECUTE 'CREATE POLICY "Aegis service role read signed audit logs"
      ON public.signed_audit_logs FOR SELECT TO service_role USING (true)';
  END IF;
END $$;
