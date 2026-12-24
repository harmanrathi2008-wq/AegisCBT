-- ==============================================================================
-- MIGRATION 57: SCHEMA RECONCILIATION, RLS LOCKDOWN & 100K HOT-TABLE INDEXES
-- ==============================================================================
-- Fixes schema drifts caught in the repository-wide deep audit:
--   1. Drops legacy students self-update RLS policy (06) and revokes write
--      privileges from PUBLIC/anon/authenticated on students, exam_results,
--      and announcements; revokes UPDATE/DELETE/TRUNCATE on candidate_consents
--      from service_role.
--   2. Reconciles exam_late_requests ('consumed' status + reason default),
--      exam_results (updated_at, subjective_scores), exam_sessions
--      (last_heartbeat_at), session_activity (role), proctoring_events
--      (nullable legacy session_id), proctoring_sessions (camera/mic status),
--      and batches (batch_type CHECK alignment).
--   3. Adds missing hot-path indexes for session verification, audit chain
--      scans, proctoring retention purges, and student result lookups.
-- ==============================================================================

-- 1. Privilege & RLS hardening
DROP POLICY IF EXISTS "Students self update access" ON public.students;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.students FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.exam_results FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.announcements FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.candidate_consents') IS NOT NULL THEN
    EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.candidate_consents FROM service_role';
  END IF;
END $$;

-- 2. Schema reconciliation
DO $$
DECLARE
  chk RECORD;
BEGIN
  -- 2a. exam_late_requests: allow 'consumed' status and supply safe default for reason
  IF to_regclass('public.exam_late_requests') IS NOT NULL THEN
    FOR chk IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'exam_late_requests'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%status%'
    LOOP
      EXECUTE format('ALTER TABLE public.exam_late_requests DROP CONSTRAINT IF EXISTS %I', chk.conname);
    END LOOP;

    ALTER TABLE public.exam_late_requests
      ADD CONSTRAINT exam_late_requests_status_check
      CHECK (status IN ('pending', 'approved', 'rejected', 'consumed'));

    ALTER TABLE public.exam_late_requests
      ALTER COLUMN reason SET DEFAULT 'Candidate requested exam access';
  END IF;

  -- 2b. exam_results: updated_at + subjective_scores
  IF to_regclass('public.exam_results') IS NOT NULL THEN
    ALTER TABLE public.exam_results
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
      ADD COLUMN IF NOT EXISTS subjective_scores JSONB DEFAULT '{}'::jsonb;
  END IF;

  -- 2c. exam_sessions: last_heartbeat_at
  IF to_regclass('public.exam_sessions') IS NOT NULL THEN
    ALTER TABLE public.exam_sessions
      ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ;
  END IF;

  -- 2d. session_activity: role metadata column
  IF to_regclass('public.session_activity') IS NOT NULL THEN
    ALTER TABLE public.session_activity
      ADD COLUMN IF NOT EXISTS role TEXT;
  END IF;

  -- 2e. proctoring_events: allow NULL on legacy 07.session_id column when proctoring_session_id or standalone events are used
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'proctoring_events' AND column_name = 'session_id'
  ) THEN
    ALTER TABLE public.proctoring_events ALTER COLUMN session_id DROP NOT NULL;
  END IF;

  -- 2f. proctoring_sessions: camera_status & microphone_status text fields
  IF to_regclass('public.proctoring_sessions') IS NOT NULL THEN
    ALTER TABLE public.proctoring_sessions
      ADD COLUMN IF NOT EXISTS camera_status TEXT DEFAULT 'unknown',
      ADD COLUMN IF NOT EXISTS microphone_status TEXT DEFAULT 'unknown';
  END IF;

  -- 2g. batches: align batch_type CHECK constraint across legacy ('NORMAL','ADVANCED','ULTRA_ADVANCED') and 'cohort'
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'batches' AND column_name = 'batch_type'
  ) THEN
    FOR chk IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'batches'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%batch_type%'
    LOOP
      EXECUTE format('ALTER TABLE public.batches DROP CONSTRAINT IF EXISTS %I', chk.conname);
    END LOOP;

    ALTER TABLE public.batches
      ADD CONSTRAINT batches_batch_type_check
      CHECK (batch_type IS NULL OR batch_type IN ('NORMAL', 'ADVANCED', 'ULTRA_ADVANCED', 'cohort'));
  END IF;
END $$;

-- 3. Hot-table performance indexes
CREATE INDEX IF NOT EXISTS idx_session_activity_refresh_hash
  ON public.session_activity (refresh_token_hash);

CREATE INDEX IF NOT EXISTS idx_session_activity_user_active
  ON public.session_activity (user_id, last_active DESC);

CREATE INDEX IF NOT EXISTS idx_signed_audit_logs_created_at
  ON public.signed_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_proctoring_events_occurred_at
  ON public.proctoring_events (occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_exam_results_student_status
  ON public.exam_results (student_id, status);

DO $$
BEGIN
  IF to_regclass('public.proctoring_evidence') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_proctoring_evidence_expires_at
      ON public.proctoring_evidence (expires_at);
  END IF;

  IF to_regclass('public.intrusion_alerts') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_intrusion_alerts_created_at
      ON public.intrusion_alerts (created_at DESC);
  END IF;
END $$;
