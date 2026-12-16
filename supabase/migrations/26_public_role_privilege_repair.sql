-- HRTA Portal: remove residual browser-role access introduced by historical grants.
-- The Express server uses service_role for database operations. Public browser
-- access is limited to the published_* views from migration 25. Narrow
-- authenticated ownership policies remain available for existing client flows.
BEGIN;

DO $$
DECLARE
  protected_table TEXT;
  policy_row RECORD;
BEGIN
  FOREACH protected_table IN ARRAY ARRAY[
    'students', 'admins', 'questions', 'exams', 'exam_results',
    'proctor_locks', 'support_tickets', 'audit_logs', 'signed_audit_logs',
    'firewall_rules', 'mail_logs', 'session_activity', 'personal_assignments',
    'student_batch_enrollments', 'exam_batch_access', 'exam_late_requests',
    'batches', 'batch_announcements', 'batch_study_materials',
    'messages', 'tasks', 'exam_sessions', 'proctoring_sessions',
    'proctoring_events', 'exam_proctoring_settings', 'scorecard_tokens'
  ] LOOP
    IF to_regclass('public.' || protected_table) IS NOT NULL THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON TABLE public.%I FROM anon',
        protected_table
      );

      FOR policy_row IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = protected_table
          AND (
            'anon' = ANY(roles)
            OR 'public' = ANY(roles)
            OR COALESCE(qual, '') IN ('true', '(true)')
            OR COALESCE(with_check, '') IN ('true', '(true)')
          )
      LOOP
        EXECUTE format(
          'DROP POLICY IF EXISTS %I ON public.%I',
          policy_row.policyname,
          protected_table
        );
      END LOOP;

      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON TABLE public.%I FROM authenticated',
        protected_table
      );
      IF protected_table <> 'questions' AND EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = protected_table
          AND 'authenticated' = ANY(roles)
      ) THEN
        EXECUTE format(
          'GRANT ALL PRIVILEGES ON TABLE public.%I TO authenticated',
          protected_table
        );
      END IF;
    END IF;
  END LOOP;
END
$$;

REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- Ensure schema columns exist on base tables before creating views
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS subject TEXT;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS duration_minutes INT DEFAULT 60;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS total_marks INT DEFAULT 100;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS passing_marks INT DEFAULT 40;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS start_time TIMESTAMPTZ;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS end_time TIMESTAMPTZ;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'published';
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS questions_count INT DEFAULT 0;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS access_mode TEXT DEFAULT 'public';
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS class_category TEXT DEFAULT 'All';
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.questions ADD COLUMN IF NOT EXISTS question_type TEXT DEFAULT 'mcq';
ALTER TABLE public.questions ADD COLUMN IF NOT EXISTS marks INT DEFAULT 1;
ALTER TABLE public.questions ADD COLUMN IF NOT EXISTS order_index INT DEFAULT 0;

-- Ensure safe published views exist before granting permissions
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

COMMIT;
