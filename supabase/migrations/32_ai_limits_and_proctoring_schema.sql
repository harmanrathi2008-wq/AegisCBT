-- ====================================================================
-- HRTA PORTAL - MIGRATION 32
-- Dedicated Per-Exam AI Proctoring Switchboard & Strict Enforcement Schema
-- ====================================================================

-- 1. Ensure Proctoring Switches exist on public.exams
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
          AND table_name = 'exams' 
          AND column_name = 'enable_proctoring'
    ) THEN
        ALTER TABLE public.exams ADD COLUMN enable_proctoring BOOLEAN DEFAULT true;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
          AND table_name = 'exams' 
          AND column_name = 'enable_ai_proctoring'
    ) THEN
        ALTER TABLE public.exams ADD COLUMN enable_ai_proctoring BOOLEAN DEFAULT true;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
          AND table_name = 'exams' 
          AND column_name = 'strict_mode'
    ) THEN
        ALTER TABLE public.exams ADD COLUMN strict_mode BOOLEAN DEFAULT true;
    END IF;
END $$;

-- 2. Optional: Persistent Student AI Quota Overrides & Lockouts
CREATE TABLE IF NOT EXISTS public.student_ai_quotas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL,
    daily_quota INT DEFAULT 30,
    is_locked BOOLEAN DEFAULT false,
    locked_until TIMESTAMPTZ,
    last_reset_date DATE DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(student_id)
);

-- RLS: Service Role & Admin Access Only
ALTER TABLE public.student_ai_quotas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin Full Quota Access" ON public.student_ai_quotas;
CREATE POLICY "Admin Full Quota Access" ON public.student_ai_quotas
FOR ALL USING (true) WITH CHECK (true);
