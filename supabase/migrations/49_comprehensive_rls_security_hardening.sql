-- ============================================================================
-- Migration 49: Comprehensive Zero-Trust RLS, Search-Path & Blind-Index Hardening
-- ============================================================================
-- Goals:
--   1. Add email_blind_hash + index on public.students for O(1) encrypted lookups
--   2. Enable RLS + service_role policies across ALL public base tables
--   3. Harden the 8 previously un-RLS'd tables (plans, exam_sections,
--      question_options, feature_flags, proctoring_policies,
--      proctoring_incidents, proctoring_reviews, proctoring_model_versions)
--   4. Drop residual permissive USING (true) / WITH CHECK (true) policies
--      granted to anon/authenticated/public roles (batch_doubts,
--      batch_certificates, shield_security_events, proctor_snapshots,
--      live_telemetry_events, student_ai_quotas, batch_policies,
--      student_policy_overrides, announcements, study_materials, etc.)
--   5. Replace any broken admins.user_id check (from migration 37) with a safe
--      public.hrta_is_admin() helper checking public.admins.id
--   6. Pin SET search_path = public, pg_temp on every SECURITY DEFINER function
-- ============================================================================

-- 1. O(1) Blind-Hash Column on public.students for Encrypted Email Lookups
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'students'
    ) THEN
        ALTER TABLE public.students ADD COLUMN IF NOT EXISTS email_blind_hash TEXT;
        CREATE INDEX IF NOT EXISTS idx_students_email_blind_hash
            ON public.students(email_blind_hash);
    END IF;
END $$;

-- 2. Schema-Safe Admin Helper Function (uses public.admins.id instead of missing admins.user_id)
CREATE OR REPLACE FUNCTION public.hrta_is_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    uid uuid := auth.uid();
    found_admin boolean := false;
BEGIN
    IF uid IS NULL THEN
        RETURN false;
    END IF;
    SELECT EXISTS (
        SELECT 1 FROM public.admins a
        WHERE a.id = uid
          AND COALESCE(a.status, 'active') <> 'disabled'
    ) INTO found_admin;
    RETURN COALESCE(found_admin, false);
EXCEPTION
    WHEN undefined_table OR undefined_column THEN
        RETURN false;
END;
$$;

-- 3. Drop Any Broken admins.user_id Policies Created by Legacy Migrations & Enforce Safe Admin Policies
DO $$
DECLARE
    pol record;
BEGIN
    FOR pol IN
        SELECT schemaname, tablename, policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND (
              COALESCE(qual, '') ILIKE '%admins.user_id%'
              OR COALESCE(with_check, '') ILIKE '%admins.user_id%'
          )
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
    END LOOP;
END $$;

-- 4. Enable RLS & Ensure service_role Full Access on ALL public Base Tables
DO $$
DECLARE
    tbl text;
BEGIN
    FOR tbl IN
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('DROP POLICY IF EXISTS "Service role full access on %I" ON public.%I', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY "Service role full access on %I" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
            tbl, tbl
        );
    END LOOP;
END $$;

-- 5. Dynamically Drop Any Non-service_role Policy With Blanket USING (true) / WITH CHECK (true)
DO $$
DECLARE
    pol record;
    qual_clean text;
    check_clean text;
BEGIN
    FOR pol IN
        SELECT tablename, policyname, roles, qual, with_check
        FROM pg_policies
        WHERE schemaname = 'public'
    LOOP
        IF NOT (pol.roles @> ARRAY['service_role']::name[] AND cardinality(pol.roles) = 1) THEN
            qual_clean := lower(regexp_replace(COALESCE(pol.qual, ''), '[\s()]+', '', 'g'));
            check_clean := lower(regexp_replace(COALESCE(pol.with_check, ''), '[\s()]+', '', 'g'));
            IF qual_clean = 'true' OR check_clean = 'true' THEN
                EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
            END IF;
        END IF;
    END LOOP;
END $$;

-- 6. Explicit Hardening for Previously Un-RLS'd & Sensitive Tables
DO $$
DECLARE
    target_tbl text;
    strict_tables text[] := ARRAY[
        'plans',
        'exam_sections',
        'question_options',
        'feature_flags',
        'proctoring_policies',
        'proctoring_incidents',
        'proctoring_reviews',
        'proctoring_model_versions',
        'batch_doubts',
        'batch_certificates',
        'shield_security_events',
        'proctor_snapshots',
        'live_telemetry_events',
        'student_ai_quotas',
        'batch_policies',
        'student_policy_overrides',
        'proctor_face_snapshots'
    ];
BEGIN
    FOREACH target_tbl IN ARRAY strict_tables
    LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_name = target_tbl
              AND table_type = 'BASE TABLE'
        ) THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target_tbl);
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', target_tbl);
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', target_tbl);
            EXECUTE format('DROP POLICY IF EXISTS "Admin scoped access on %I" ON public.%I', target_tbl, target_tbl);
            EXECUTE format(
                'CREATE POLICY "Admin scoped access on %I" ON public.%I FOR ALL TO authenticated USING (public.hrta_is_admin()) WITH CHECK (public.hrta_is_admin())',
                target_tbl, target_tbl
            );
        END IF;
    END LOOP;
END $$;

-- Explicit zero-trust read policy on public.announcements for authenticated users only (no blanket true)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'announcements' AND table_type = 'BASE TABLE'
    ) THEN
        ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS "Public read access for announcements" ON public.announcements;
        DROP POLICY IF EXISTS "Authenticated read active announcements" ON public.announcements;
        CREATE POLICY "Authenticated read active announcements" ON public.announcements
            FOR SELECT TO authenticated
            USING (auth.uid() IS NOT NULL);
    END IF;
END $$;

-- Explicit zero-trust read restriction on public.study_materials (service_role + admins only via PostgREST; Express mediates batch ACLs)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'study_materials' AND table_type = 'BASE TABLE'
    ) THEN
        ALTER TABLE public.study_materials ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS "Public read access for study materials" ON public.study_materials;
        DROP POLICY IF EXISTS "Admin read study materials" ON public.study_materials;
        CREATE POLICY "Admin read study materials" ON public.study_materials
            FOR ALL TO authenticated
            USING (public.hrta_is_admin())
            WITH CHECK (public.hrta_is_admin());
    END IF;
END $$;

-- Active plan catalog read-only for authenticated users when is_active column is present
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'plans' AND column_name = 'is_active'
    ) THEN
        GRANT SELECT ON TABLE public.plans TO authenticated;
        DROP POLICY IF EXISTS "Authenticated read active plans" ON public.plans;
        CREATE POLICY "Authenticated read active plans" ON public.plans
            FOR SELECT TO authenticated
            USING (is_active = true);
    END IF;
END $$;

-- Candidate owner-only read policy on student_ai_quotas & batch_certificates where student_id is UUID-compatible
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'student_ai_quotas' AND column_name = 'student_id'
    ) THEN
        GRANT SELECT ON TABLE public.student_ai_quotas TO authenticated;
        DROP POLICY IF EXISTS "Student read own AI quota" ON public.student_ai_quotas;
        CREATE POLICY "Student read own AI quota" ON public.student_ai_quotas
            FOR SELECT TO authenticated
            USING (auth.uid() IS NOT NULL AND student_id::text = auth.uid()::text);
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'batch_certificates' AND column_name = 'student_id'
    ) THEN
        GRANT SELECT ON TABLE public.batch_certificates TO authenticated;
        DROP POLICY IF EXISTS "Student read own batch certificates" ON public.batch_certificates;
        CREATE POLICY "Student read own batch certificates" ON public.batch_certificates
            FOR SELECT TO authenticated
            USING (auth.uid() IS NOT NULL AND student_id::text = auth.uid()::text);
    END IF;
END $$;

-- 7. Pin Safe search_path Across ALL SECURITY DEFINER Functions in public
DO $$
DECLARE
    fn record;
BEGIN
    FOR fn IN
        SELECT p.oid::regprocedure AS func_sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.prosecdef = true
    LOOP
        EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', fn.func_sig);
    END LOOP;
END $$;
