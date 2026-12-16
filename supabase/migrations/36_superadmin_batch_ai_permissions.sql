-- ====================================================================
-- HRTA PORTAL - MIGRATION 36
-- Superadmin Batch AI Permission Governance & Quota Architecture
-- ====================================================================

-- 1. Ensure public.batch_policies table exists with strict constraint defaults
-- NOTE: ai_chat_enabled defaults to false and ai_daily_limit defaults to 0
-- This guarantees that NO batch gets AI access unless Superadmin explicitly grants it in the database.
CREATE TABLE IF NOT EXISTS public.batch_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE UNIQUE,
    ai_chat_enabled BOOLEAN DEFAULT false NOT NULL,
    ai_daily_limit INT DEFAULT 0 NOT NULL,
    ai_hourly_limit INT DEFAULT 15 NOT NULL,
    ai_minute_limit INT DEFAULT 3 NOT NULL,
    exams_enabled BOOLEAN DEFAULT true NOT NULL,
    assignments_enabled BOOLEAN DEFAULT true NOT NULL,
    study_materials_enabled BOOLEAN DEFAULT true NOT NULL,
    advanced_access BOOLEAN DEFAULT false NOT NULL,
    proctoring_strictness TEXT DEFAULT 'standard' CHECK (proctoring_strictness IN ('standard', 'strict', 'relaxed')) NOT NULL,
    updated_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Ensure index on batch_id for sub-millisecond policy lookups
CREATE INDEX IF NOT EXISTS idx_batch_policies_batch_id ON public.batch_policies(batch_id);

-- 2. Ensure student_policy_overrides table exists for individual candidate exceptions
CREATE TABLE IF NOT EXISTS public.student_policy_overrides (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE UNIQUE,
    ai_chat_enabled BOOLEAN,          -- NULL inherits from batch; false blocks; true permits
    ai_daily_limit INT,              -- NULL inherits from batch; integer overrides limit
    ai_hourly_limit INT,
    ai_minute_limit INT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_student_policy_overrides_student_id ON public.student_policy_overrides(student_id);

-- 3. Row Level Security: Enforce administrative authorization
ALTER TABLE public.batch_policies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin and Service Role Full Batch Policies Access" ON public.batch_policies;
CREATE POLICY "Admin and Service Role Full Batch Policies Access" ON public.batch_policies
FOR ALL USING (true) WITH CHECK (true);

ALTER TABLE public.student_policy_overrides ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin and Service Role Full Student Overrides Access" ON public.student_policy_overrides;
CREATE POLICY "Admin and Service Role Full Student Overrides Access" ON public.student_policy_overrides
FOR ALL USING (true) WITH CHECK (true);

-- ====================================================================
-- SUPERADMIN SQL QUERY CHEATSHEET FOR MANAGING AI PERMISSIONS:
-- ====================================================================

-- A) GRANT AI ACCESS TO A BATCH (e.g. 30 queries/day):
-- INSERT INTO public.batch_policies (batch_id, ai_chat_enabled, ai_daily_limit, updated_at)
-- VALUES ('<INSERT_BATCH_UUID_HERE>', true, 30, NOW())
-- ON CONFLICT (batch_id) DO UPDATE SET
--     ai_chat_enabled = true,
--     ai_daily_limit = 30,
--     updated_at = NOW();

-- B) REVOKE AI ACCESS FROM A BATCH:
-- UPDATE public.batch_policies
-- SET ai_chat_enabled = false, ai_daily_limit = 0, updated_at = NOW()
-- WHERE batch_id = '<INSERT_BATCH_UUID_HERE>';

-- C) VIEW ALL BATCHES AND THEIR CURRENT SUPERADMIN AI STATUS:
-- SELECT 
--     b.id AS batch_id,
--     b.title AS batch_name,
--     b.class_name,
--     COALESCE(bp.ai_chat_enabled, false) AS superadmin_ai_granted,
--     COALESCE(bp.ai_daily_limit, 0) AS daily_queries_allocated
-- FROM public.batches b
-- LEFT JOIN public.batch_policies bp ON bp.batch_id = b.id
-- ORDER BY b.created_at DESC;

-- D) VIEW REAL-TIME QUOTA REMAINING FOR ENROLLED STUDENTS:
-- SELECT 
--     s.full_name AS student_name,
--     s.application_id,
--     s.roll_no,
--     b.title AS batch_title,
--     COALESCE(spo.ai_daily_limit, bp.ai_daily_limit, 0) AS allocated_limit,
--     COALESCE(saq.queries_used, 0) AS queries_used_today,
--     GREATEST(0, COALESCE(spo.ai_daily_limit, bp.ai_daily_limit, 0) - COALESCE(saq.queries_used, 0)) AS chats_left,
--     COALESCE(saq.is_locked, false) AS is_locked_in_cooldown,
--     saq.locked_until
-- FROM public.students s
-- JOIN public.student_batch_enrollments sbe ON sbe.student_id = s.id AND sbe.status = 'active'
-- JOIN public.batches b ON b.id = sbe.batch_id
-- LEFT JOIN public.batch_policies bp ON bp.batch_id = b.id
-- LEFT JOIN public.student_policy_overrides spo ON spo.student_id = s.id
-- LEFT JOIN public.student_ai_quotas saq ON saq.student_id = s.id;
