-- ==============================================================================
-- Migration 47: Telemetry RLS Lockdown & 100k Concurrent Scale Composite Indexes
-- ==============================================================================
-- 1. Eliminates overly permissive anon/authenticated SELECT policies on
--    public.active_visitor_sessions (which previously exposed visitor IPs,
--    coordinates, user-agents, and routes via PostgREST).
-- 2. Adds idempotent composite indexes for 100k concurrent exam-taking,
--    draft saving, personal assignment checks, and batch analytics queries.
-- ==============================================================================

-- 1. Lockdown active_visitor_sessions RLS (admins & service_role only)
DO $$
BEGIN
  IF to_regclass('public.active_visitor_sessions') IS NOT NULL THEN
    ALTER TABLE public.active_visitor_sessions ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "anon_read_active_sessions" ON public.active_visitor_sessions;
    DROP POLICY IF EXISTS "admin_read_all_active_sessions" ON public.active_visitor_sessions;

    CREATE POLICY "admin_read_all_active_sessions" ON public.active_visitor_sessions
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.admins WHERE admins.id = auth.uid()
        )
      );
  END IF;
END $$;

-- 2. Composite indexes for 100k concurrent student exam delivery & analytics
DO $$
BEGIN
  IF to_regclass('public.exam_results') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_exam_results_exam_student_status
      ON public.exam_results (exam_id, student_id, status);
    CREATE INDEX IF NOT EXISTS idx_exam_results_student_exam_started
      ON public.exam_results (student_id, exam_id, started_at DESC);
  END IF;

  IF to_regclass('public.student_batch_enrollments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_sbe_batch_status_student
      ON public.student_batch_enrollments (batch_id, status, student_id);
  END IF;

  IF to_regclass('public.personal_assignments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_pa_student_exam_status
      ON public.personal_assignments (student_id, exam_id, status);
  END IF;

  IF to_regclass('public.exam_late_requests') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_elr_student_exam_status
      ON public.exam_late_requests (student_id, exam_id, status);
  END IF;

  IF to_regclass('public.questions') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_questions_exam_order
      ON public.questions (exam_id, order_index);
  END IF;
END $$;
