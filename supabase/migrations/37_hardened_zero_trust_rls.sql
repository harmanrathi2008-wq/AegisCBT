-- ==============================================================================
-- HRTA SECURE SYSTEM™ — MIGRATION 37: ZERO-TRUST BATCH-SCOPED RLS HARDENING
-- ==============================================================================
-- Eliminates broad USING (true) policies on study_materials and task_shares.
-- Enforces strict batch-scoped authorization and candidate tenant isolation.

-- 1. HARDEN STUDY_MATERIALS RLS
ALTER TABLE IF EXISTS public.study_materials ENABLE ROW LEVEL SECURITY;

ALTER TABLE IF EXISTS public.study_materials
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS target_student_id UUID;

DROP POLICY IF EXISTS "Public read access for study materials" ON public.study_materials;
DROP POLICY IF EXISTS "Allow authenticated read study_materials" ON public.study_materials;
DROP POLICY IF EXISTS "Student Scoped Read - study_materials" ON public.study_materials;
DROP POLICY IF EXISTS "Service Role Full Access - study_materials_v2" ON public.study_materials;
DROP POLICY IF EXISTS "Full access for batch_study_materials" ON public.batch_study_materials;
DROP POLICY IF EXISTS "Student Scoped Read - batch_study_materials" ON public.batch_study_materials;
DROP POLICY IF EXISTS "Service Role Full Access - batch_study_materials_v2" ON public.batch_study_materials;

-- Scoped Student Reading: Only view materials for batches they are actively enrolled in OR public items
CREATE POLICY "Student Scoped Read - study_materials" ON public.study_materials
FOR SELECT TO authenticated
USING (
  is_public = true 
  OR batch_id IS NULL
  OR target_student_id = auth.uid()
  OR batch_id IN (
    SELECT batch_id 
    FROM public.student_batch_enrollments 
    WHERE student_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.admins WHERE id = auth.uid()
  )
);

-- Service Role Full Access
DROP POLICY IF EXISTS "Service Role Full Access - study_materials_v2" ON public.study_materials;
CREATE POLICY "Service Role Full Access - study_materials_v2" ON public.study_materials
FOR ALL TO service_role
USING (true)
WITH CHECK (true);

-- Batch Study Materials Scoped Policy
ALTER TABLE IF EXISTS public.batch_study_materials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Student Scoped Read - batch_study_materials" ON public.batch_study_materials;
CREATE POLICY "Student Scoped Read - batch_study_materials" ON public.batch_study_materials
FOR SELECT TO authenticated
USING (
  target_student_id = auth.uid()
  OR batch_id IN (
    SELECT batch_id 
    FROM public.student_batch_enrollments 
    WHERE student_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.admins WHERE id = auth.uid()
  )
);

DROP POLICY IF EXISTS "Service Role Full Access - batch_study_materials_v2" ON public.batch_study_materials;
CREATE POLICY "Service Role Full Access - batch_study_materials_v2" ON public.batch_study_materials
FOR ALL TO service_role
USING (true)
WITH CHECK (true);

-- 2. HARDEN TASK SHARING AND COLLABORATION RLS
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'task_shares') THEN
    ALTER TABLE public.task_shares ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.task_shares ADD COLUMN IF NOT EXISTS target_student_id UUID;
    DROP POLICY IF EXISTS "Allow all authenticated read task_shares" ON public.task_shares;
    DROP POLICY IF EXISTS "task_share_read_all" ON public.task_shares;
    DROP POLICY IF EXISTS "Owner or Recipient Read - task_shares" ON public.task_shares;
    DROP POLICY IF EXISTS "Service Role Full Access - task_shares" ON public.task_shares;

    CREATE POLICY "Owner or Recipient Read - task_shares" ON public.task_shares
    FOR SELECT TO authenticated
    USING (
      shared_by = auth.uid() 
      OR shared_with = auth.uid()
      OR target_student_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.admins WHERE id = auth.uid())
    );

    DROP POLICY IF EXISTS "Service Role Full Access - task_shares" ON public.task_shares;
    CREATE POLICY "Service Role Full Access - task_shares" ON public.task_shares
    FOR ALL TO service_role
    USING (true)
    WITH CHECK (true);
  END IF;
END $$;
