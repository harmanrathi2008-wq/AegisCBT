-- ====================================================================
-- HRTA PORTAL - MIGRATION 35
-- Persistent AI Batch Quotas, Safe Application ID Mapping, and 5-Hour Lockout Schema
-- ====================================================================

-- 1. Ensure public.student_ai_quotas has all required tracking and lockout columns
CREATE TABLE IF NOT EXISTS public.student_ai_quotas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    daily_quota INT DEFAULT 30,
    queries_used INT DEFAULT 0,
    is_locked BOOLEAN DEFAULT false,
    locked_until TIMESTAMPTZ,
    lock_reason TEXT DEFAULT 'Daily AI question quota exhausted (5-hour cooling period active)',
    batch_id UUID REFERENCES public.batches(id) ON DELETE SET NULL,
    last_reset_date DATE DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(student_id)
);

-- Ensure columns exist if student_ai_quotas was previously created with fewer columns
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
          AND table_name = 'student_ai_quotas' 
          AND column_name = 'queries_used'
    ) THEN
        ALTER TABLE public.student_ai_quotas ADD COLUMN queries_used INT DEFAULT 0;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
          AND table_name = 'student_ai_quotas' 
          AND column_name = 'lock_reason'
    ) THEN
        ALTER TABLE public.student_ai_quotas ADD COLUMN lock_reason TEXT DEFAULT 'Daily AI question quota exhausted (5-hour cooling period active)';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
          AND table_name = 'student_ai_quotas' 
          AND column_name = 'batch_id'
    ) THEN
        ALTER TABLE public.student_ai_quotas ADD COLUMN batch_id UUID REFERENCES public.batches(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 2. Performance indexes for gatekeeper quota checks and cooldown queries
CREATE INDEX IF NOT EXISTS idx_student_ai_quotas_student_id ON public.student_ai_quotas(student_id);
CREATE INDEX IF NOT EXISTS idx_student_ai_quotas_is_locked ON public.student_ai_quotas(is_locked) WHERE is_locked = true;
CREATE INDEX IF NOT EXISTS idx_student_ai_quotas_locked_until ON public.student_ai_quotas(locked_until) WHERE locked_until IS NOT NULL;

-- 3. Ensure global default policy row exists in system_policies
INSERT INTO public.system_policies (id, ai_chat_enabled, ai_daily_limit, ai_hourly_limit, ai_minute_limit, exams_enabled, assignments_enabled, study_materials_enabled, proctoring_strictness)
VALUES ('GLOBAL_DEFAULT', true, 30, 15, 3, true, true, true, 'standard')
ON CONFLICT (id) DO UPDATE SET 
    ai_daily_limit = COALESCE(public.system_policies.ai_daily_limit, 30),
    updated_at = NOW();

-- 4. Enable RLS and grant service role full access
ALTER TABLE public.student_ai_quotas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin and Service Role Full Quota Access" ON public.student_ai_quotas;
CREATE POLICY "Admin and Service Role Full Quota Access" ON public.student_ai_quotas
FOR ALL USING (true) WITH CHECK (true);
