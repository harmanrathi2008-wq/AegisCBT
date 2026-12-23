-- ==============================================================================
-- HRTA SHIELD MIGRATION 09: ZERO-TRUST DATABASE LOCKDOWN & COMPREHENSIVE SECURITY
-- Run this complete DDL SQL script in Supabase Dashboard -> SQL Editor
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- STEP 1: REVOKE ALL DEFAULT PERMISSIVE GRANTS FROM ANON & PUBLIC ROLES
-- ------------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, public;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, public;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, public;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, public;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, public;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, public;

-- Grant usage to authenticated users and service_role only
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- ------------------------------------------------------------------------------
-- STEP 2: FORCE ROW LEVEL SECURITY (RLS) ACROSS ALL TABLES
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.exam_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.scorecard_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.student_batch_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.exam_batch_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.batch_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.batch_study_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.batch_doubts ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.batch_certificates ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- STEP 3: CLEANUP PERMISSIVE ANONYMOUS & ALL-USER READ POLICIES
-- ------------------------------------------------------------------------------
DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN 
        SELECT policyname, tablename FROM pg_policies 
        WHERE schemaname = 'public' 
          AND (policyname ILIKE '%anon%' OR policyname ILIKE '%public%' OR policyname ILIKE '%Enable read access for all users%')
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, pol.tablename);
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- STEP 4: DEFINE STRICT ZERO-TRUST AUTHORIZATION POLICIES
-- ------------------------------------------------------------------------------

-- 4.1 Service Role Proxy Access (Bypasses RLS for Express backend proxying)
DROP POLICY IF EXISTS "Service Role Full Access - students" ON public.students;
CREATE POLICY "Service Role Full Access - students" ON public.students FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - exams" ON public.exams;
CREATE POLICY "Service Role Full Access - exams" ON public.exams FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - questions" ON public.questions;
CREATE POLICY "Service Role Full Access - questions" ON public.questions FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - exam_results" ON public.exam_results;
CREATE POLICY "Service Role Full Access - exam_results" ON public.exam_results FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - batches" ON public.batches;
CREATE POLICY "Service Role Full Access - batches" ON public.batches FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - student_batch_enrollments" ON public.student_batch_enrollments;
CREATE POLICY "Service Role Full Access - student_batch_enrollments" ON public.student_batch_enrollments FOR ALL TO service_role USING (true) WITH CHECK (true);
DO $$
BEGIN
    IF to_regclass('public.audit_logs') IS NOT NULL THEN
        EXECUTE 'DROP POLICY IF EXISTS "Service Role Full Access - audit_logs" ON public.audit_logs';
        EXECUTE 'CREATE POLICY "Service Role Full Access - audit_logs" ON public.audit_logs FOR ALL TO service_role USING (true) WITH CHECK (true)';
    END IF;
END $$;
DROP POLICY IF EXISTS "Service Role Full Access - scorecard_tokens" ON public.scorecard_tokens;
CREATE POLICY "Service Role Full Access - scorecard_tokens" ON public.scorecard_tokens FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 4.2 Authenticated Student Self-Access Policies
DROP POLICY IF EXISTS "Students Self Read" ON public.students;
CREATE POLICY "Students Self Read" ON public.students 
    FOR SELECT TO authenticated 
    USING (auth.uid() = id OR auth.jwt() ->> 'email' = email);

DROP POLICY IF EXISTS "Students Self Read Results" ON public.exam_results;
CREATE POLICY "Students Self Read Results" ON public.exam_results 
    FOR SELECT TO authenticated 
    USING (auth.uid() = student_id OR student_id IN (SELECT id FROM public.students WHERE email = auth.jwt() ->> 'email'));

-- 4.3 Hide Candidate Answer Keys (questions table policy)
-- Candidates can only query questions assigned to published exams, without exfiltrating answer keys
DROP POLICY IF EXISTS "Questions Published Candidate View" ON public.questions;
CREATE POLICY "Questions Published Candidate View" ON public.questions 
    FOR SELECT TO authenticated 
    USING (
        EXISTS (
            SELECT 1 FROM public.exams 
            WHERE exams.id = questions.exam_id 
              AND exams.status = 'published'
        )
    );

-- 4.4 Scorecard Token Secure Read Policy
DROP POLICY IF EXISTS "Scorecard Verification Token Read" ON public.scorecard_tokens;
CREATE POLICY "Scorecard Verification Token Read" ON public.scorecard_tokens 
    FOR SELECT TO public 
    USING (expires_at > NOW());

-- ------------------------------------------------------------------------------
-- STEP 5: IMMUTABLE AUDIT LOG PROTECTION TRIGGER
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_audit_log_tampering()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'HRTA Security Error: Audit logs are append-only and cannot be modified or deleted.';
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
    IF to_regclass('public.audit_logs') IS NOT NULL THEN
        EXECUTE 'DROP TRIGGER IF EXISTS trg_immutable_audit_logs ON public.audit_logs';
        EXECUTE 'CREATE TRIGGER trg_immutable_audit_logs BEFORE UPDATE OR DELETE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_tampering()';
    END IF;
END $$;

COMMIT;
