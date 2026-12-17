-- ==============================================================================
-- Migration 50: 100k Concurrent Scale Composite Indexes & Audit Queue Support
-- ==============================================================================
-- Adds idempotent high-selectivity composite indexes eliminating sequential scans
-- across 100,000+ concurrent learners during dashboard loads, exam launches,
-- leaderboard generation, proctoring active-session monitors, and result ranking.
-- Note: Uses CREATE INDEX IF NOT EXISTS (migration runner executes inside DO block).
-- ==============================================================================

DO $$
BEGIN
  IF to_regclass('public.student_batch_enrollments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_sbe_student_status_batch
      ON public.student_batch_enrollments (student_id, status, batch_id);
  END IF;

  IF to_regclass('public.exam_results') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_exam_results_exam_status_started
      ON public.exam_results (exam_id, status, started_at DESC);

    CREATE INDEX IF NOT EXISTS idx_exam_results_status_started
      ON public.exam_results (status, started_at DESC);

    CREATE INDEX IF NOT EXISTS idx_exam_results_exam_status_score
      ON public.exam_results (exam_id, status, total_score DESC);
  END IF;

  IF to_regclass('public.exam_batch_access') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_exam_batch_access_exam_batch
      ON public.exam_batch_access (exam_id, batch_id);
  END IF;

  IF to_regclass('public.exam_assignments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_exam_assignments_exam_batch_student
      ON public.exam_assignments (exam_id, batch_id, student_id);
  END IF;

  IF to_regclass('public.proctoring_events') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_proctoring_events_student_exam_occ
      ON public.proctoring_events (student_id, exam_id, occurred_at DESC);
  END IF;
END $$;
