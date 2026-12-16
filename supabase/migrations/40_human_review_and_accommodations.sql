-- ============================================================================
-- Migration 40: Human-in-the-Loop Proctoring Review, Accommodations & Retention
-- ============================================================================
-- Adds explicit columns for:
--  1. Human invigilator review dispositions (CLEARED_FALSE_POSITIVE / CONFIRMED_FLAGGED)
--  2. Evidence provenance/trust boundary (client_reported_signal vs server_observed_*)
--  3. Configurable evidence retention expiration timestamp (student privacy TTL)
--  4. Server-stored candidate accommodations on exam_results
-- ============================================================================

ALTER TABLE IF EXISTS public.proctoring_events
  ADD COLUMN IF NOT EXISTS review_status TEXT DEFAULT 'PENDING_HUMAN_REVIEW',
  ADD COLUMN IF NOT EXISTS reviewer_id TEXT,
  ADD COLUMN IF NOT EXISTS admin_notes TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS evidence_trust TEXT DEFAULT 'client_reported_signal',
  ADD COLUMN IF NOT EXISTS effective_weight INTEGER,
  ADD COLUMN IF NOT EXISTS retention_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_proctoring_events_retention_expires
  ON public.proctoring_events (retention_expires_at)
  WHERE retention_expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_proctoring_events_review_lookup
  ON public.proctoring_events (exam_id, student_id, review_status);

ALTER TABLE IF EXISTS public.exam_results
  ADD COLUMN IF NOT EXISTS accommodations JSONB DEFAULT '{}'::jsonb;
