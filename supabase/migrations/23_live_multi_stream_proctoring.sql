-- ============================================================================
-- HRTA PROCTORING: Migration 23 - Live Multi-Stream Proctoring & Multi-Viewer State
-- Safe, fully idempotent script for Supabase SQL Editor
-- ============================================================================

-- 1. Ensure required extensions exist
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Enhance proctoring_sessions with screen sharing and publisher lifecycle columns
DO $$ 
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'proctoring_sessions') THEN
    ALTER TABLE public.proctoring_sessions
      ADD COLUMN IF NOT EXISTS screen_connected BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS screen_status TEXT DEFAULT 'inactive',
      ADD COLUMN IF NOT EXISTS camera_status TEXT DEFAULT 'inactive',
      ADD COLUMN IF NOT EXISTS microphone_status TEXT DEFAULT 'inactive',
      ADD COLUMN IF NOT EXISTS publisher_status TEXT DEFAULT 'active',
      ADD COLUMN IF NOT EXISTS exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Add check constraint safely if constraint does not exist
DO $$ 
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'proctoring_sessions') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'proctoring_sessions_screen_status_check'
    ) THEN
      ALTER TABLE public.proctoring_sessions 
        ADD CONSTRAINT proctoring_sessions_screen_status_check 
        CHECK (screen_status IN ('inactive', 'sharing', 'stopped', 'invalid', 'failed'));
    END IF;
  END IF;
EXCEPTION
  WHEN OTHERS THEN NULL;
END $$;

-- 3. Enhance webrtc_signaling_state for multi-viewer and late-join negotiation
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'webrtc_signaling_state') THEN
    ALTER TABLE public.webrtc_signaling_state
      ADD COLUMN IF NOT EXISTS viewer_id TEXT DEFAULT 'admin_default',
      ADD COLUMN IF NOT EXISTS screen_offer JSONB,
      ADD COLUMN IF NOT EXISTS screen_answer JSONB,
      ADD COLUMN IF NOT EXISTS viewer_candidates JSONB[] DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS viewer_connected BOOLEAN DEFAULT false;
  END IF;
END $$;

-- 4. Enhance proctoring_events with evidence reference & technical classification
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'proctoring_events') THEN
    ALTER TABLE public.proctoring_events
      ADD COLUMN IF NOT EXISTS confidence NUMERIC(4,3) DEFAULT 0.850,
      ADD COLUMN IF NOT EXISTS duration_seconds INT DEFAULT 0,
      ADD COLUMN IF NOT EXISTS technical_or_behavioral TEXT DEFAULT 'behavioral',
      ADD COLUMN IF NOT EXISTS evidence_reference TEXT,
      ADD COLUMN IF NOT EXISTS review_status TEXT DEFAULT 'new',
      ADD COLUMN IF NOT EXISTS reviewed_by TEXT,
      ADD COLUMN IF NOT EXISTS review_notes TEXT;
  END IF;
END $$;

-- 5. Create indices safely
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'webrtc_signaling_state') THEN
    CREATE INDEX IF NOT EXISTS idx_webrtc_viewer ON public.webrtc_signaling_state(exam_session_id, viewer_id);
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'proctoring_sessions') THEN
    CREATE INDEX IF NOT EXISTS idx_proctoring_status ON public.proctoring_sessions(student_id, publisher_status);
  END IF;
EXCEPTION
  WHEN OTHERS THEN NULL;
END $$;

-- 6. Grant permissions to service_role
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
