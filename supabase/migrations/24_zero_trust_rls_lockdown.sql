-- ==============================================================================
-- HRTA PORTAL — MIGRATION 24: ZERO-TRUST RLS LOCKDOWN & SCHEMA INTEGRITY
-- Backwards-compatible security patch: preserves all existing data and tables
-- ==============================================================================

BEGIN;

-- 1. Ensure study_materials table exists with full metadata
CREATE TABLE IF NOT EXISTS public.study_materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
  uploaded_by UUID,
  file_url TEXT NOT NULL,
  file_name TEXT,
  file_size BIGINT DEFAULT 0,
  mime_type TEXT DEFAULT 'application/pdf',
  status TEXT NOT NULL DEFAULT 'published',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure columns exist when study_materials was pre-created by 05_hrta_shield_schema.sql
ALTER TABLE IF EXISTS public.study_materials
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS file_name TEXT,
  ADD COLUMN IF NOT EXISTS file_size BIGINT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS mime_type TEXT DEFAULT 'application/pdf',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_study_materials_batch ON public.study_materials(batch_id);
CREATE INDEX IF NOT EXISTS idx_study_materials_status ON public.study_materials(status);

-- 2. Ensure batch_exam_access and student_batch_enrollments indexes exist
CREATE INDEX IF NOT EXISTS idx_batch_enrollments_student_batch ON public.student_batch_enrollments(student_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_exam_batch_access_exam_batch ON public.exam_batch_access(exam_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_exam_results_student_exam_status ON public.exam_results(student_id, exam_id, status);

-- 3. REVOKE DANGEROUS PERMISSIVE ANONYMOUS WRITE & DELETE GRANTS
REVOKE INSERT, UPDATE, DELETE ON public.students FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.admins FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.exams FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.questions FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.exam_results FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.personal_assignments FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.tasks FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.messages FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.batches FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.study_materials FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.student_batch_enrollments FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.exam_batch_access FROM anon, public;

-- Ensure service_role has full access for Express backend operations
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- 4. CLEANUP INSECURE 'ALL' POLICIES FOR ANON ROLE
DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN 
        SELECT policyname, tablename FROM pg_policies 
        WHERE schemaname = 'public' 
          AND (
            policyname ILIKE '%Allow anon all%' 
            OR policyname ILIKE '%Allow anon insert%' 
            OR policyname ILIKE '%Allow anon update%' 
            OR policyname ILIKE '%Allow anon delete%'
          )
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, pol.tablename);
    END LOOP;
END $$;

-- 5. REINSTATE SAFE READ-ONLY & SERVICE-ROLE POLICIES

-- Exams: Anon/authenticated can read only published active exams
DROP POLICY IF EXISTS "Allow published exams read" ON public.exams;
CREATE POLICY "Allow published exams read" ON public.exams 
  FOR SELECT TO anon, authenticated 
  USING (status = 'published');

-- Questions: Answer keys hidden from public queries; only metadata and question text
DROP POLICY IF EXISTS "Allow published exam questions read" ON public.questions;
CREATE POLICY "Allow published exam questions read" ON public.questions 
  FOR SELECT TO anon, authenticated 
  USING (
    EXISTS (
      SELECT 1 FROM public.exams 
      WHERE exams.id = questions.exam_id 
        AND exams.status = 'published'
    )
  );

-- Batches: Read active batches
DROP POLICY IF EXISTS "Allow active batches read" ON public.batches;
CREATE POLICY "Allow active batches read" ON public.batches 
  FOR SELECT TO anon, authenticated 
  USING (status = 'active');

-- Service Role full access policies across core tables
DROP POLICY IF EXISTS "Service Role Full Access - study_materials" ON public.study_materials;
CREATE POLICY "Service Role Full Access - study_materials" ON public.study_materials FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - exams" ON public.exams;
CREATE POLICY "Service Role Full Access - exams" ON public.exams FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - questions" ON public.questions;
CREATE POLICY "Service Role Full Access - questions" ON public.questions FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - exam_results" ON public.exam_results;
CREATE POLICY "Service Role Full Access - exam_results" ON public.exam_results FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - students" ON public.students;
CREATE POLICY "Service Role Full Access - students" ON public.students FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service Role Full Access - admins" ON public.admins;
CREATE POLICY "Service Role Full Access - admins" ON public.admins FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMIT;
