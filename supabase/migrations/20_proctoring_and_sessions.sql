-- ============================================================================
-- HRTA PROCTORING: Clean Database Migration
-- SAFE VERSION - No conflicts, uses DROP IF EXISTS
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =========================
-- 1. EXAM SESSIONS
-- =========================

DROP TABLE IF EXISTS public.exam_sessions CASCADE;

CREATE TABLE public.exam_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'paused', 'submitted', 'locked')),
  started_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  expires_at TIMESTAMP WITH TIME ZONE DEFAULT (now() + interval '3 hours'),
  proctoring_session_version INT DEFAULT 0,
  reconnect_count INT DEFAULT 0,
  reconnect_token TEXT UNIQUE DEFAULT gen_random_uuid()::text,
  submitted_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

CREATE INDEX idx_exam_sessions_student ON public.exam_sessions(student_id);
CREATE INDEX idx_exam_sessions_exam ON public.exam_sessions(exam_id);

ALTER TABLE public.exam_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS exam_sessions_select ON public.exam_sessions;
CREATE POLICY exam_sessions_select ON public.exam_sessions FOR SELECT 
  USING (auth.uid() = student_id);

-- =========================
-- 2. PROCTORING SESSIONS
-- =========================

DROP TABLE IF EXISTS public.proctoring_sessions CASCADE;

CREATE TABLE public.proctoring_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_session_id UUID NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  connection_status TEXT DEFAULT 'connecting' CHECK (connection_status IN ('connecting', 'connected', 'disconnected', 'reconnecting', 'failed')),
  risk_score INT DEFAULT 0 CHECK (risk_score >= 0 AND risk_score <= 100),
  risk_level TEXT DEFAULT 'normal' CHECK (risk_level IN ('normal', 'observe', 'review', 'high', 'critical')),
  camera_connected BOOLEAN DEFAULT false,
  microphone_connected BOOLEAN DEFAULT false,
  fullscreen_active BOOLEAN DEFAULT true,
  started_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  last_heartbeat_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  ended_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

CREATE INDEX idx_proctoring_exam_session ON public.proctoring_sessions(exam_session_id);
CREATE INDEX idx_proctoring_student ON public.proctoring_sessions(student_id);

ALTER TABLE public.proctoring_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS proctoring_select ON public.proctoring_sessions;
CREATE POLICY proctoring_select ON public.proctoring_sessions FOR SELECT 
  USING (auth.uid() = student_id);

-- =========================
-- 3. PROCTORING EVENTS
-- =========================

CREATE TABLE IF NOT EXISTS public.proctoring_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proctoring_session_id UUID REFERENCES public.proctoring_sessions(id) ON DELETE CASCADE,
  exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  severity TEXT DEFAULT 'info' CHECK (severity IN ('info', 'low', 'medium', 'high', 'warning', 'critical')),
  confidence NUMERIC DEFAULT 1.0,
  duration_seconds INT DEFAULT 0,
  technical_or_behavioral TEXT DEFAULT 'behavioral',
  risk_points INT DEFAULT 0,
  metadata JSONB DEFAULT '{}',
  review_status TEXT DEFAULT 'PENDING_HUMAN_REVIEW' CHECK (review_status IN ('new', 'reviewed', 'approved', 'rejected', 'dismissed', 'PENDING_HUMAN_REVIEW', 'CLEARED_FALSE_POSITIVE', 'CONFIRMED_FLAGGED')),
  reviewed_at TIMESTAMP WITH TIME ZONE,
  admin_notes TEXT,
  occurred_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

ALTER TABLE public.proctoring_events
  ADD COLUMN IF NOT EXISTS proctoring_session_id UUID REFERENCES public.proctoring_sessions(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS duration_seconds INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS technical_or_behavioral TEXT DEFAULT 'behavioral',
  ADD COLUMN IF NOT EXISTS risk_points INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS review_status TEXT DEFAULT 'PENDING_HUMAN_REVIEW',
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS admin_notes TEXT,
  ADD COLUMN IF NOT EXISTS occurred_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_proctoring_events_session ON public.proctoring_events(proctoring_session_id);
CREATE INDEX IF NOT EXISTS idx_proctoring_events_type ON public.proctoring_events(event_type);

ALTER TABLE public.proctoring_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS events_select ON public.proctoring_events;
CREATE POLICY events_select ON public.proctoring_events FOR SELECT 
  USING (auth.uid() = student_id);

-- =========================
-- 4. EXAM PROCTORING SETTINGS
-- =========================

DROP TABLE IF EXISTS public.exam_proctoring_settings CASCADE;

CREATE TABLE public.exam_proctoring_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL UNIQUE REFERENCES public.exams(id) ON DELETE CASCADE,
  enabled BOOLEAN DEFAULT true,
  require_camera BOOLEAN DEFAULT true,
  require_microphone BOOLEAN DEFAULT false,
  require_fullscreen BOOLEAN DEFAULT true,
  max_reconnects INT DEFAULT 3 CHECK (max_reconnects > 0),
  evidence_retention_days INT DEFAULT 30 CHECK (evidence_retention_days > 0),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

CREATE INDEX idx_proctoring_settings_exam ON public.exam_proctoring_settings(exam_id);

ALTER TABLE public.exam_proctoring_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_select ON public.exam_proctoring_settings;
CREATE POLICY settings_select ON public.exam_proctoring_settings FOR SELECT USING (true);

-- =========================
-- 5. WEBRTC SIGNALING STATE
-- =========================

DROP TABLE IF EXISTS public.webrtc_signaling_state CASCADE;

CREATE TABLE public.webrtc_signaling_state (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_session_id UUID NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  proctoring_session_version INT DEFAULT 0,
  offer JSONB,
  answer JSONB,
  student_pubkey JSONB,
  admin_pubkey JSONB,
  student_candidates JSONB[] DEFAULT '{}',
  admin_candidates JSONB[] DEFAULT '{}',
  admin_connected BOOLEAN DEFAULT false,
  expires_at TIMESTAMP WITH TIME ZONE DEFAULT (now() + interval '10 minutes'),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

CREATE INDEX idx_webrtc_exam_session ON public.webrtc_signaling_state(exam_session_id);
CREATE INDEX idx_webrtc_expires ON public.webrtc_signaling_state(expires_at);

ALTER TABLE public.webrtc_signaling_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS signaling_select ON public.webrtc_signaling_state;
CREATE POLICY signaling_select ON public.webrtc_signaling_state FOR SELECT 
  USING (auth.uid() = student_id);

-- =========================
-- 6. EXAM DRAFT VERSIONS
-- =========================

DROP TABLE IF EXISTS public.exam_draft_versions CASCADE;

CREATE TABLE public.exam_draft_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_result_id UUID NOT NULL REFERENCES public.exam_results(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  revision_number INT NOT NULL CHECK (revision_number > 0),
  answers JSONB DEFAULT '{}',
  saved_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  UNIQUE(exam_result_id, revision_number)
);

CREATE INDEX idx_exam_draft_result ON public.exam_draft_versions(exam_result_id);

ALTER TABLE public.exam_draft_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS draft_select ON public.exam_draft_versions;
CREATE POLICY draft_select ON public.exam_draft_versions FOR SELECT 
  USING (auth.uid() = student_id);

-- =========================
-- 7. TURN CREDENTIALS
-- =========================

DROP TABLE IF EXISTS public.turn_credentials CASCADE;

CREATE TABLE public.turn_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  turn_server_url TEXT NOT NULL,
  username TEXT NOT NULL,
  credential TEXT NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

CREATE INDEX idx_turn_active ON public.turn_credentials(is_active);

ALTER TABLE public.turn_credentials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS turn_block ON public.turn_credentials;
CREATE POLICY turn_block ON public.turn_credentials USING (false);

-- =========================
-- 8. PROCTORING EVIDENCE
-- =========================

DROP TABLE IF EXISTS public.proctoring_evidence CASCADE;

CREATE TABLE public.proctoring_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proctoring_event_id UUID NOT NULL REFERENCES public.proctoring_events(id) ON DELETE CASCADE,
  proctoring_session_id UUID NOT NULL REFERENCES public.proctoring_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  evidence_type TEXT CHECK (evidence_type IN ('screenshot', 'video_frame', 'log_entry')),
  file_url TEXT NOT NULL,
  uploaded_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
  expires_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);

CREATE INDEX idx_evidence_session ON public.proctoring_evidence(proctoring_session_id);

ALTER TABLE public.proctoring_evidence ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evidence_block ON public.proctoring_evidence;
CREATE POLICY evidence_block ON public.proctoring_evidence USING (false);

-- =========================
-- 9. UTILITY FUNCTIONS
-- =========================

CREATE OR REPLACE FUNCTION public.cleanup_expired_signaling()
RETURNS void AS $$
  DELETE FROM public.webrtc_signaling_state WHERE expires_at < now();
$$ LANGUAGE sql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.calculate_risk_level(score INT)
RETURNS TEXT AS $$
  SELECT CASE 
    WHEN score >= 90 THEN 'critical'
    WHEN score >= 75 THEN 'high'
    WHEN score >= 50 THEN 'review'
    WHEN score >= 25 THEN 'observe'
    ELSE 'normal'
  END;
$$ LANGUAGE sql IMMUTABLE;

-- =========================
-- 10. TRIGGERS
-- =========================

CREATE OR REPLACE FUNCTION update_timestamp()
RETURNS TRIGGER AS $$
BEGIN 
  NEW.updated_at = now(); 
  RETURN NEW; 
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS exam_sessions_update ON public.exam_sessions;
CREATE TRIGGER exam_sessions_update BEFORE UPDATE ON public.exam_sessions 
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

DROP TRIGGER IF EXISTS proctoring_update ON public.proctoring_sessions;
CREATE TRIGGER proctoring_update BEFORE UPDATE ON public.proctoring_sessions 
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- =========================
-- 11. GRANTS
-- =========================

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- ============================================================================
-- ✅ MIGRATION COMPLETE - Ready for production
-- ============================================================================
