-- ============================================================================
-- Migration 45: Full Schema Reconciliation, Constraints Alignment & Safe RLS RPC
-- Idempotently aligns base schemas (05..44) with server.js & backend routes so
-- fresh PostgreSQL/Supabase setups and upgraded deployments both succeed cleanly.
-- ============================================================================

-- 1. Reconcile `students` columns & nullability
ALTER TABLE IF EXISTS public.students
  ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE IF EXISTS public.students
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS date_of_birth TEXT,
  ADD COLUMN IF NOT EXISTS dob TEXT,
  ADD COLUMN IF NOT EXISTS application_no TEXT,
  ADD COLUMN IF NOT EXISTS application_number TEXT,
  ADD COLUMN IF NOT EXISTS roll_number TEXT,
  ADD COLUMN IF NOT EXISTS current_status TEXT,
  ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'General',
  ADD COLUMN IF NOT EXISTS class_name TEXT,
  ADD COLUMN IF NOT EXISTS gender TEXT,
  ADD COLUMN IF NOT EXISTS father_name TEXT,
  ADD COLUMN IF NOT EXISTS mother_name TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS photo_url TEXT,
  ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_banned BOOLEAN DEFAULT false;

-- 2. Reconcile `admins` columns, nullability & role check
ALTER TABLE IF EXISTS public.admins
  ALTER COLUMN username DROP NOT NULL,
  ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE IF EXISTS public.admins
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active';

ALTER TABLE IF EXISTS public.admins DROP CONSTRAINT IF EXISTS admins_role_check;
ALTER TABLE IF EXISTS public.admins
  ADD CONSTRAINT admins_role_check
  CHECK (role IN ('super_admin', 'superadmin', 'admin', 'proctor'));

-- 3. Reconcile `questions` columns & question_type constraint
ALTER TABLE IF EXISTS public.questions
  ADD COLUMN IF NOT EXISTS positive_marks NUMERIC DEFAULT 4,
  ADD COLUMN IF NOT EXISTS negative_marks NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS subject TEXT,
  ADD COLUMN IF NOT EXISTS topic TEXT,
  ADD COLUMN IF NOT EXISTS section TEXT,
  ADD COLUMN IF NOT EXISTS solution TEXT,
  ADD COLUMN IF NOT EXISTS numerical_tolerance TEXT,
  ADD COLUMN IF NOT EXISTS difficulty TEXT,
  ADD COLUMN IF NOT EXISTS max_images INT DEFAULT 5,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS scoring_policy TEXT,
  ADD COLUMN IF NOT EXISTS image_url TEXT;

ALTER TABLE IF EXISTS public.questions DROP CONSTRAINT IF EXISTS questions_question_type_check;
ALTER TABLE IF EXISTS public.questions
  ADD CONSTRAINT questions_question_type_check
  CHECK (question_type IN (
    'mcq', 'tf', 'descriptive', 'short',
    'mcq_single', 'mcq_multiple', 'single', 'multiple',
    'true_false', 'numerical', 'numerical_integer', 'numerical_decimal', 'subjective'
  ));

-- 4. Reconcile `exam_results` columns & status constraint
ALTER TABLE IF EXISTS public.exam_results
  ADD COLUMN IF NOT EXISTS total_score NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attempt_number INT DEFAULT 1,
  ADD COLUMN IF NOT EXISTS correct_count INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS wrong_count INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unattempted_count INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rank INT,
  ADD COLUMN IF NOT EXISTS percentile NUMERIC,
  ADD COLUMN IF NOT EXISTS accuracy NUMERIC,
  ADD COLUMN IF NOT EXISTS proctoring_score NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS subject_breakdown JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS marks_adjustments JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS question_statuses JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;

ALTER TABLE IF EXISTS public.exam_results DROP CONSTRAINT IF EXISTS exam_results_status_check;
ALTER TABLE IF EXISTS public.exam_results
  ADD CONSTRAINT exam_results_status_check
  CHECK (status IN ('in_progress', 'submitted', 'completed', 'flagged', 'evaluated', 'reviewed', 'published', 'blocked'));

-- 5. Reconcile `batches` columns
ALTER TABLE IF EXISTS public.batches
  ADD COLUMN IF NOT EXISTS batch_type TEXT DEFAULT 'cohort';

-- 6. Reconcile `proctoring_events` nullable session, exam_id & constraints
ALTER TABLE IF EXISTS public.proctoring_events
  ALTER COLUMN proctoring_session_id DROP NOT NULL;

ALTER TABLE IF EXISTS public.proctoring_events
  ADD COLUMN IF NOT EXISTS exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS confidence NUMERIC DEFAULT 1.0,
  ADD COLUMN IF NOT EXISTS duration_seconds INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS technical_or_behavioral TEXT DEFAULT 'behavioral';

ALTER TABLE IF EXISTS public.proctoring_events DROP CONSTRAINT IF EXISTS proctoring_events_severity_check;
ALTER TABLE IF EXISTS public.proctoring_events
  ADD CONSTRAINT proctoring_events_severity_check
  CHECK (severity IN ('info', 'low', 'medium', 'high', 'warning', 'critical'));

ALTER TABLE IF EXISTS public.proctoring_events DROP CONSTRAINT IF EXISTS proctoring_events_review_status_check;
ALTER TABLE IF EXISTS public.proctoring_events
  ADD CONSTRAINT proctoring_events_review_status_check
  CHECK (review_status IN (
    'new', 'reviewed', 'approved', 'rejected', 'dismissed',
    'PENDING_HUMAN_REVIEW', 'CLEARED_FALSE_POSITIVE', 'CONFIRMED_FLAGGED'
  ));

-- 7. Safe read-only RLS introspection helper (used by /api/admin/security/db-audit)
CREATE OR REPLACE FUNCTION public.get_rls_audit_status()
RETURNS TABLE (table_name TEXT, rls_enabled BOOLEAN)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT c.relname::TEXT AS table_name, c.relrowsecurity AS rls_enabled
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = ANY (ARRAY[
      'students', 'admins', 'exams', 'questions', 'exam_results',
      'proctor_locks', 'audit_logs', 'signed_audit_logs',
      'proctoring_events', 'personal_assignments', 'login_activities',
      'support_tickets', 'study_materials'
    ])
  ORDER BY c.relname;
$$;

REVOKE ALL ON FUNCTION public.get_rls_audit_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_rls_audit_status() TO service_role;

-- 8. Reconcile `support_tickets` columns & status constraint for public + student inquiries
ALTER TABLE IF EXISTS public.support_tickets
  ALTER COLUMN description DROP NOT NULL;

ALTER TABLE IF EXISTS public.support_tickets
  ADD COLUMN IF NOT EXISTS name TEXT,
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS message TEXT,
  ADD COLUMN IF NOT EXISTS reply_message TEXT;

ALTER TABLE IF EXISTS public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_status_check;
ALTER TABLE IF EXISTS public.support_tickets
  ADD CONSTRAINT support_tickets_status_check
  CHECK (status IN ('open', 'in_progress', 'resolved', 'closed', 'pending', 'completed'));
