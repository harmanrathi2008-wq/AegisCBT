-- ==============================================================================
-- HRTA SHIELD MIGRATION 08: STUDENT BATCHES, GATED EXAMS & SCORECARD SYSTEM
-- Run this complete SQL script in Supabase Dashboard -> SQL Editor
-- ==============================================================================

-- 1. Create Batches Table
CREATE TABLE IF NOT EXISTS public.batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    description TEXT,
    class_name TEXT NOT NULL, -- e.g. 'Class 11', 'Class 12', 'JEE Dropper'
    thumbnail_url TEXT,
    badge_text TEXT DEFAULT 'NEW', -- e.g. 'NEW', 'Hinglish', 'Infinity plan inside'
    is_free BOOLEAN DEFAULT false,
    join_code TEXT UNIQUE,
    start_date TIMESTAMPTZ DEFAULT NOW(),
    end_date TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '1 year'),
    status TEXT DEFAULT 'active', -- 'active', 'expired', 'upcoming'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Create Student Batch Enrollments Table
CREATE TABLE IF NOT EXISTS public.student_batch_enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    enrolled_at TIMESTAMPTZ DEFAULT NOW(),
    status TEXT DEFAULT 'active', -- 'active', 'expired', 'suspended'
    progress_score NUMERIC DEFAULT 0,
    CONSTRAINT unique_student_batch UNIQUE(student_id, batch_id)
);

-- 3. Create Exam Batch Access Table (Links Exams to Specific Batches)
CREATE TABLE IF NOT EXISTS public.exam_batch_access (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    exam_type TEXT DEFAULT 'mock', -- 'mock', 'dpp'
    subject_category TEXT DEFAULT 'General', -- 'Physics', 'Chemistry', 'Mathematics', 'Biology', 'General'
    chapter_name TEXT,
    access_type TEXT DEFAULT 'all_in_batch', -- 'all_in_batch', 'specific_students'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT unique_exam_batch UNIQUE(exam_id, batch_id)
);

-- 4. Create Scorecard Verification Tokens Table (Resolves Email Link Access Denied)
CREATE TABLE IF NOT EXISTS public.scorecard_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    result_id UUID REFERENCES public.exam_results(id) ON DELETE CASCADE,
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    signed_token TEXT UNIQUE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Create Batch Announcements Table
CREATE TABLE IF NOT EXISTS public.batch_announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    author_name TEXT DEFAULT 'Superadmin',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Create Batch Study Materials Table
CREATE TABLE IF NOT EXISTS public.batch_study_materials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    file_url TEXT NOT NULL,
    file_type TEXT DEFAULT 'PDF',
    subject_category TEXT DEFAULT 'General',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. Create Batch Doubts & Q&A Forum Table
CREATE TABLE IF NOT EXISTS public.batch_doubts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    answer TEXT,
    status TEXT DEFAULT 'open', -- 'open', 'resolved'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

-- 8. Create Batch Completion Certificates Table
CREATE TABLE IF NOT EXISTS public.batch_certificates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
    certificate_url TEXT,
    issued_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT unique_student_batch_cert UNIQUE(student_id, batch_id)
);

-- 9. Add Required Metadata Columns to Exams & Students Tables
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS access_mode TEXT DEFAULT 'open';
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS class_category TEXT;

ALTER TABLE public.students ADD COLUMN IF NOT EXISTS application_no TEXT;
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS dob TEXT;
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS class_name TEXT;

-- 10. Enable Row Level Security (RLS) & Define Public Access Policies
ALTER TABLE public.batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_batch_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_batch_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scorecard_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_study_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_doubts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_certificates ENABLE ROW LEVEL SECURITY;

-- Allow full access for anon/authenticated roles (Backend uses Service Key & RLS)
DROP POLICY IF EXISTS "Full access for batches" ON public.batches;
CREATE POLICY "Full access for batches" ON public.batches FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for student_batch_enrollments" ON public.student_batch_enrollments;
CREATE POLICY "Full access for student_batch_enrollments" ON public.student_batch_enrollments FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for exam_batch_access" ON public.exam_batch_access;
CREATE POLICY "Full access for exam_batch_access" ON public.exam_batch_access FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for scorecard_tokens" ON public.scorecard_tokens;
CREATE POLICY "Full access for scorecard_tokens" ON public.scorecard_tokens FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for batch_announcements" ON public.batch_announcements;
CREATE POLICY "Full access for batch_announcements" ON public.batch_announcements FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for batch_study_materials" ON public.batch_study_materials;
CREATE POLICY "Full access for batch_study_materials" ON public.batch_study_materials FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for batch_doubts" ON public.batch_doubts;
CREATE POLICY "Full access for batch_doubts" ON public.batch_doubts FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Full access for batch_certificates" ON public.batch_certificates;
CREATE POLICY "Full access for batch_certificates" ON public.batch_certificates FOR ALL USING (true) WITH CHECK (true);

-- Indexes for lightning-fast queries
CREATE INDEX IF NOT EXISTS idx_student_batch_enrollments_student ON public.student_batch_enrollments(student_id);
CREATE INDEX IF NOT EXISTS idx_student_batch_enrollments_batch ON public.student_batch_enrollments(batch_id);
CREATE INDEX IF NOT EXISTS idx_exam_batch_access_exam ON public.exam_batch_access(exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_batch_access_batch ON public.exam_batch_access(batch_id);
CREATE INDEX IF NOT EXISTS idx_scorecard_tokens_token ON public.scorecard_tokens(signed_token);
