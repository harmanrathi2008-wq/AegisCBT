-- =================================================================
-- HRTA PORTAL — MIGRATION 21: SECURITY & DATA INTEGRITY PATCH
-- =================================================================

-- 1. Create shield_security_events table / compatibility view
CREATE TABLE IF NOT EXISTS public.shield_security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT DEFAULT 'INFO',
  ip_address TEXT,
  user_id TEXT,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shield_events_created ON public.shield_security_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shield_events_user ON public.shield_security_events(user_id);

-- 2. Idempotent Index on exam_results for candidate submissions
CREATE INDEX IF NOT EXISTS idx_exam_results_candidate ON public.exam_results(exam_id, student_id);

-- 3. Grant RLS access to authenticated and service_role users
ALTER TABLE public.shield_security_events ENABLE ROW LEVEL SECURITY;

DO $$ 
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'shield_security_events' AND policyname = 'Allow select for authenticated users'
  ) THEN
    DROP POLICY IF EXISTS "Allow select for authenticated users" ON public.shield_security_events;
    CREATE POLICY "Allow select for authenticated users" 
    ON public.shield_security_events 
    FOR SELECT 
    TO authenticated 
    USING (true);
  END IF;
END $$;
