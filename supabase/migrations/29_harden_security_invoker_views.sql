-- HRTA Portal — Migration 29: Harden Published Views to SECURITY INVOKER with RLS
-- Resolves Supabase Database Linter security_definer_view advisory while guaranteeing:
-- 1. Zero leakage of correct_answer, model_answer, or explanations to PostgREST/client
-- 2. Zero disruption to public scorecard verification, exam list, and candidate exam login
-- 3. Both views execute with the privileges of the calling user (security_invoker = true)

BEGIN;

-- 1. Ensure Row Level Security is active on public.exams and public.questions
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;

-- 2. Add granular, fail-safe SELECT policies for anon and authenticated on base tables
-- Candidate/public can ONLY see exams with status = 'published'
DROP POLICY IF EXISTS "anon_select_published_exams" ON public.exams;
CREATE POLICY "anon_select_published_exams" ON public.exams
  FOR SELECT TO anon, authenticated
  USING (status = 'published');

-- Candidate/public can ONLY see questions belonging to published exams
DROP POLICY IF EXISTS "anon_select_published_questions" ON public.questions;
CREATE POLICY "anon_select_published_questions" ON public.questions
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = questions.exam_id
        AND e.status = 'published'
    )
  );

-- 3. Restrict column-level SELECT grants on questions so correct_answer/solution are NEVER readable by anon/authenticated
REVOKE SELECT ON public.questions FROM anon, authenticated;
GRANT SELECT (id, exam_id, question_text, question_type, options, marks, order_index, created_at)
  ON public.questions TO anon, authenticated;

-- Grant column-level SELECT on safe published exam fields
GRANT SELECT (id, title, subject, description, duration_minutes, total_marks, passing_marks, start_time, end_time, status, questions_count, access_mode, class_category, created_at, updated_at)
  ON public.exams TO anon, authenticated;

-- 4. Recreate views with security_invoker = true and security_barrier = true
CREATE OR REPLACE VIEW public.published_exams
WITH (security_barrier = true, security_invoker = true) AS
SELECT
  id,
  title,
  subject,
  description,
  duration_minutes,
  total_marks,
  passing_marks,
  start_time,
  end_time,
  status,
  questions_count,
  access_mode,
  class_category,
  created_at,
  updated_at
FROM public.exams
WHERE status = 'published';

CREATE OR REPLACE VIEW public.published_questions
WITH (security_barrier = true, security_invoker = true) AS
SELECT
  q.id,
  q.exam_id,
  q.question_text,
  q.question_type,
  q.options,
  q.marks,
  q.order_index,
  q.created_at
FROM public.questions AS q
JOIN public.exams AS e ON e.id = q.exam_id
WHERE e.status = 'published';

-- 5. Grant SELECT on views to anon and authenticated
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.published_exams, public.published_questions TO anon, authenticated;

COMMIT;
