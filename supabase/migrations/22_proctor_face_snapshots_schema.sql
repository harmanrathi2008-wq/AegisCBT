-- =================================================================
-- HRTA PORTAL: MIGRATION 22 - CANDIDATE FACE SNAPSHOTS SCHEMA
-- =================================================================

-- 1. Create proctor_snapshots table to store pre-exam and live verification photos
CREATE TABLE IF NOT EXISTS public.proctor_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  snapshot_url TEXT NOT NULL,
  verification_status TEXT DEFAULT 'verified',
  confidence_score NUMERIC DEFAULT 1.0,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Add indexes for high-speed proctoring lookups
CREATE INDEX IF NOT EXISTS idx_proctor_snapshots_student ON public.proctor_snapshots(student_id);
CREATE INDEX IF NOT EXISTS idx_proctor_snapshots_exam ON public.proctor_snapshots(exam_id);
CREATE INDEX IF NOT EXISTS idx_proctor_snapshots_created ON public.proctor_snapshots(created_at DESC);

-- 3. Add face_snapshot_url column to exam_results if missing
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'exam_results' AND column_name = 'face_snapshot_url'
  ) THEN
    ALTER TABLE public.exam_results ADD COLUMN face_snapshot_url TEXT;
  END IF;
END $$;

-- 4. Add snapshot_url column to students table if missing
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'students' AND column_name = 'snapshot_url'
  ) THEN
    ALTER TABLE public.students ADD COLUMN snapshot_url TEXT;
  END IF;
END $$;

-- 5. Enable Row Level Security (RLS) & Add Select/Insert Policies
ALTER TABLE public.proctor_snapshots ENABLE ROW LEVEL SECURITY;

DO $$ 
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'proctor_snapshots' AND policyname = 'Allow select for authenticated users'
  ) THEN
    DROP POLICY IF EXISTS "Allow select for authenticated users" ON public.proctor_snapshots;
    CREATE POLICY "Allow select for authenticated users" 
    ON public.proctor_snapshots 
    FOR SELECT 
    TO authenticated 
    USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'proctor_snapshots' AND policyname = 'Allow insert for authenticated users'
  ) THEN
    DROP POLICY IF EXISTS "Allow insert for authenticated users" ON public.proctor_snapshots;
    CREATE POLICY "Allow insert for authenticated users" 
    ON public.proctor_snapshots 
    FOR INSERT 
    TO authenticated 
    WITH CHECK (true);
  END IF;
END $$;
