-- ====================================================================
-- AEGISCBT PORTAL - MIGRATION 07
-- Comprehensive Multi-Tenant Institutes, Teachers, Exam Sections,
-- Rich Question Options, Real-Time Proctoring Sessions, AI Analysis & Feature Flags
-- ====================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. PLANS & FEATURE FLAGS TABLE
CREATE TABLE IF NOT EXISTS public.plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    max_students INT DEFAULT 500,
    max_exams INT DEFAULT 100,
    storage_limit_mb INT DEFAULT 5000,
    proctoring_enabled BOOLEAN DEFAULT true,
    ai_enabled BOOLEAN DEFAULT true,
    ai_image_solving_enabled BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed default institute plan
INSERT INTO public.plans (name, slug, max_students, max_exams, proctoring_enabled, ai_enabled)
VALUES ('Standard Institute Plan', 'standard-institute', 1000, 500, true, true)
ON CONFLICT (slug) DO NOTHING;

-- 3. INSTITUTES TABLE (Multi-Tenant Isolation)
CREATE TABLE IF NOT EXISTS public.institutes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    code TEXT UNIQUE NOT NULL,
    domain TEXT,
    plan_id UUID REFERENCES public.plans(id),
    settings JSONB DEFAULT '{"allow_self_registration": true, "theme": "dark"}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed primary default institute
INSERT INTO public.institutes (name, code, domain)
VALUES ('AegisCBT Default Institute', 'AEGIS-MAIN', 'localhost')
ON CONFLICT (code) DO NOTHING;

-- 4. TEACHERS TABLE
CREATE TABLE IF NOT EXISTS public.teachers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institute_id UUID REFERENCES public.institutes(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    phone TEXT,
    password_hash TEXT NOT NULL,
    department TEXT,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. UPDATE EXISTING TABLES FOR MULTI-TENANT ISOLATION
ALTER TABLE public.students 
ADD COLUMN IF NOT EXISTS institute_id UUID REFERENCES public.institutes(id) ON DELETE SET NULL;

ALTER TABLE public.admins 
ADD COLUMN IF NOT EXISTS institute_id UUID REFERENCES public.institutes(id) ON DELETE SET NULL;

ALTER TABLE public.exams 
ADD COLUMN IF NOT EXISTS institute_id UUID REFERENCES public.institutes(id) ON DELETE CASCADE,
ADD COLUMN IF NOT EXISTS teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS negative_marking NUMERIC DEFAULT 0,
ADD COLUMN IF NOT EXISTS partial_marking BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS shuffle_questions BOOLEAN DEFAULT true,
ADD COLUMN IF NOT EXISTS shuffle_options BOOLEAN DEFAULT true;

-- 6. EXAM SECTIONS TABLE
CREATE TABLE IF NOT EXISTS public.exam_sections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    instructions TEXT,
    order_index INT DEFAULT 0,
    duration_minutes INT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. RICH QUESTION OPTIONS TABLE
CREATE TABLE IF NOT EXISTS public.question_options (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
    option_key TEXT NOT NULL, -- 'A', 'B', 'C', 'D'
    option_text TEXT,
    option_image_url TEXT,
    is_correct BOOLEAN DEFAULT false,
    order_index INT DEFAULT 0
);

-- Update questions table for advanced question types and image support
ALTER TABLE public.questions
ADD COLUMN IF NOT EXISTS section_id UUID REFERENCES public.exam_sections(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS image_url TEXT,
ADD COLUMN IF NOT EXISTS subject TEXT,
ADD COLUMN IF NOT EXISTS chapter TEXT,
ADD COLUMN IF NOT EXISTS topic TEXT,
ADD COLUMN IF NOT EXISTS difficulty TEXT DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
ADD COLUMN IF NOT EXISTS negative_marks NUMERIC DEFAULT 0,
ADD COLUMN IF NOT EXISTS numerical_answer NUMERIC,
ADD COLUMN IF NOT EXISTS tags TEXT[];

-- 8. PROCTORING SESSIONS TABLE
CREATE TABLE IF NOT EXISTS public.proctoring_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    attempt_id UUID REFERENCES public.exam_results(id) ON DELETE CASCADE,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'completed', 'terminated', 'disconnected')),
    overall_risk_score INT DEFAULT 0,
    risk_level TEXT DEFAULT 'LOW' CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    camera_status BOOLEAN DEFAULT true,
    microphone_status BOOLEAN DEFAULT true,
    tab_switch_count INT DEFAULT 0,
    ai_proctoring_report JSONB DEFAULT '{}'::jsonb,
    started_at TIMESTAMPTZ DEFAULT NOW(),
    ended_at TIMESTAMPTZ
);

-- 9. PROCTORING EVENTS TABLE
CREATE TABLE IF NOT EXISTS public.proctoring_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.proctoring_sessions(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL, -- 'TAB_SWITCH', 'FACE_LOST', 'MULTIPLE_FACES', 'AUDIO_NOISE', 'FULLSCREEN_EXIT'
    severity TEXT DEFAULT 'LOW' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    confidence NUMERIC DEFAULT 1.0,
    evidence_url TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    timestamp TIMESTAMPTZ DEFAULT NOW()
);

-- 10. AI ANALYSIS & DOUBT SOLVER TABLE
CREATE TABLE IF NOT EXISTS public.ai_analysis (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    user_role TEXT DEFAULT 'student',
    request_type TEXT NOT NULL, -- 'DOUBT_SOLVER', 'IMAGE_QUESTION_OCR', 'STUDY_ASSISTANT', 'PROCTORING_SYNTHESIS'
    prompt_text TEXT,
    image_url TEXT,
    response_data JSONB NOT NULL,
    provider TEXT DEFAULT 'gemini',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 11. FEATURE FLAGS & SETTINGS
CREATE TABLE IF NOT EXISTS public.feature_flags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key TEXT UNIQUE NOT NULL,
    enabled BOOLEAN DEFAULT true,
    description TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.feature_flags (key, enabled, description) VALUES
('realtime_proctoring', true, 'Enable live camera/mic proctoring monitoring'),
('ai_doubt_solver', true, 'Enable AI image and text doubt solver'),
('mfa_enforcement', false, 'Require mandatory MFA for admin logins')
ON CONFLICT (key) DO NOTHING;

-- 12. RLS POLICIES FOR SECURE ACCESS
ALTER TABLE public.institutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proctoring_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proctoring_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_analysis ENABLE ROW LEVEL SECURITY;

-- Allow public read access to active feature flags
DROP POLICY IF EXISTS "Public Feature Flags Read" ON public.feature_flags;
CREATE POLICY "Public Feature Flags Read" ON public.feature_flags
FOR SELECT USING (true);
