-- ==============================================================================
-- HRTA SHIELD MIGRATION 12: SUPERADMIN DASHBOARD, BATCH MANAGEMENT, ATTENDANCE & TARGETED ACCESS
-- Run this complete script in Supabase SQL Editor
-- ==============================================================================

-- 1. Batches Table & Banner Support
CREATE TABLE IF NOT EXISTS public.batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    description TEXT,
    class_name TEXT NOT NULL, -- e.g. 'Class 11', 'Class 12', 'DROPPERS'
    thumbnail_url TEXT,
    banner_url TEXT, -- Batch Banner image URL inside batch view
    badge_text TEXT DEFAULT 'NEW',
    is_free BOOLEAN DEFAULT false,
    join_code TEXT UNIQUE,
    start_date TIMESTAMPTZ DEFAULT NOW(),
    end_date TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '1 year'),
    status TEXT DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.batches ADD COLUMN IF NOT EXISTS banner_url TEXT;

-- 2. Student Batch Enrollments Table
CREATE TABLE IF NOT EXISTS public.student_batch_enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    enrolled_at TIMESTAMPTZ DEFAULT NOW(),
    status TEXT DEFAULT 'active', -- 'active', 'suspended', 'expired'
    progress_score NUMERIC DEFAULT 0,
    CONSTRAINT unique_student_batch UNIQUE(student_id, batch_id)
);

-- 3. Exam Assignments Table
CREATE TABLE IF NOT EXISTS public.exam_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    access_type TEXT DEFAULT 'batch', -- 'batch' or 'individual_student'
    assigned_by UUID,
    custom_start_time TIMESTAMPTZ,
    custom_end_time TIMESTAMPTZ,
    note TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- SAFELY ADD MISSING COLUMNS IF exam_assignments PRE-EXISTED
ALTER TABLE public.exam_assignments ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE;
ALTER TABLE public.exam_assignments ADD COLUMN IF NOT EXISTS student_id UUID REFERENCES public.students(id) ON DELETE CASCADE;
ALTER TABLE public.exam_assignments ADD COLUMN IF NOT EXISTS access_type TEXT DEFAULT 'batch';
ALTER TABLE public.exam_assignments ADD COLUMN IF NOT EXISTS assigned_by UUID;
ALTER TABLE public.exam_assignments ADD COLUMN IF NOT EXISTS custom_start_time TIMESTAMPTZ;
ALTER TABLE public.exam_assignments ADD COLUMN IF NOT EXISTS custom_end_time TIMESTAMPTZ;
ALTER TABLE public.exam_assignments ADD COLUMN IF NOT EXISTS note TEXT;

-- Ensure student_id is nullable (so tests can be assigned to an entire batch without requiring student_id)
ALTER TABLE public.exam_assignments ALTER COLUMN student_id DROP NOT NULL;

-- 4. Student Attendance Table
CREATE TABLE IF NOT EXISTS public.student_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    date DATE DEFAULT CURRENT_DATE,
    status TEXT DEFAULT 'present', -- 'present', 'absent', 'late', 'excused'
    marked_by UUID,
    remarks TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.student_attendance ADD COLUMN IF NOT EXISTS remarks TEXT;

-- 5. Batch Announcements Table
CREATE TABLE IF NOT EXISTS public.batch_announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    target_student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    author_name TEXT DEFAULT 'Superadmin',
    file_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.batch_announcements ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE;
ALTER TABLE public.batch_announcements ADD COLUMN IF NOT EXISTS target_student_id UUID REFERENCES public.students(id) ON DELETE CASCADE;
ALTER TABLE public.batch_announcements ADD COLUMN IF NOT EXISTS file_url TEXT;

-- 6. Batch Study Materials Table
CREATE TABLE IF NOT EXISTS public.batch_study_materials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    target_student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    file_url TEXT NOT NULL,
    file_type TEXT DEFAULT 'PDF',
    subject_category TEXT DEFAULT 'General',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.batch_study_materials ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE;
ALTER TABLE public.batch_study_materials ADD COLUMN IF NOT EXISTS target_student_id UUID REFERENCES public.students(id) ON DELETE CASCADE;
ALTER TABLE public.batch_study_materials ADD COLUMN IF NOT EXISTS description TEXT;

-- 7. Performance Indexes (Created AFTER columns are guaranteed to exist)
CREATE INDEX IF NOT EXISTS idx_student_batch_enrollments_student ON public.student_batch_enrollments(student_id);
CREATE INDEX IF NOT EXISTS idx_student_batch_enrollments_batch ON public.student_batch_enrollments(batch_id);
CREATE INDEX IF NOT EXISTS idx_exam_assignments_exam ON public.exam_assignments(exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_assignments_batch ON public.exam_assignments(batch_id);
CREATE INDEX IF NOT EXISTS idx_exam_assignments_student ON public.exam_assignments(student_id);
CREATE INDEX IF NOT EXISTS idx_student_attendance_student_batch ON public.student_attendance(student_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_batch_announcements_batch_student ON public.batch_announcements(batch_id, target_student_id);
CREATE INDEX IF NOT EXISTS idx_batch_study_materials_batch_student ON public.batch_study_materials(batch_id, target_student_id);

-- 8. Enable Row Level Security (RLS) & Define Access Policies
ALTER TABLE public.batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_batch_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_study_materials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Full access for batches" ON public.batches;
CREATE POLICY "Full access for batches" ON public.batches FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for student_batch_enrollments" ON public.student_batch_enrollments;
CREATE POLICY "Full access for student_batch_enrollments" ON public.student_batch_enrollments FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for exam_assignments" ON public.exam_assignments;
CREATE POLICY "Full access for exam_assignments" ON public.exam_assignments FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for student_attendance" ON public.student_attendance;
CREATE POLICY "Full access for student_attendance" ON public.student_attendance FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for batch_announcements" ON public.batch_announcements;
CREATE POLICY "Full access for batch_announcements" ON public.batch_announcements FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for batch_study_materials" ON public.batch_study_materials;
CREATE POLICY "Full access for batch_study_materials" ON public.batch_study_materials FOR ALL USING (true) WITH CHECK (true);
