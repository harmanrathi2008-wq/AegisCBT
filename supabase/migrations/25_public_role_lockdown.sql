-- HRTA Portal — corrective public-role lockdown
-- This migration intentionally supersedes permissive grants from migrations 10,
-- 11, and 23 without rewriting those historical migrations.
--
-- Apply this migration to the database; it does not deploy or alter production
-- by itself. The service_role remains the backend's administrative path.

BEGIN;

-- Revoke broad table reads from roles that can be used directly from a browser.
-- In particular, these tables contain credentials, candidate data, submissions,
-- private communications, tokens, or answer keys.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'students', 'admins', 'questions', 'exams', 'exam_results',
    'personal_assignments', 'exam_late_requests', 'exam_assignments',
    'student_batch_enrollments', 'exam_batch_access', 'scorecard_tokens',
    'support_tickets', 'messages', 'audit_logs', 'login_logs',
    'active_sessions', 'exam_sessions', 'exam_draft_versions',
    'signed_audit_logs', 'session_activity'
  ] LOOP
    IF to_regclass('public.' || table_name) IS NOT NULL THEN
      EXECUTE format(
        'REVOKE SELECT ON TABLE public.%I FROM anon, authenticated',
        table_name
      );
    END IF;
  END LOOP;
END
$$;

-- Prevent future table creation from silently restoring the broad grant.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE SELECT ON TABLES FROM anon, authenticated;

-- Public exam metadata is exposed through a deliberately allow-listed view.
CREATE OR REPLACE VIEW public.published_exams
WITH (security_barrier = true) AS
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

-- Never expose correct_answer/model_answer (or explanation) through PostgREST.
CREATE OR REPLACE VIEW public.published_questions
WITH (security_barrier = true) AS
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

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.published_exams, public.published_questions TO anon, authenticated;

-- Revoke any previously-created public policies on the protected base tables.
DROP POLICY IF EXISTS "Allow anon select questions" ON public.questions;
DROP POLICY IF EXISTS "Allow anon select exams" ON public.exams;
DROP POLICY IF EXISTS "exams_anon_select" ON public.exams;
DROP POLICY IF EXISTS "students_anon_select" ON public.students;

COMMIT;
