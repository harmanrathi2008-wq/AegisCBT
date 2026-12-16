-- ====================================================================
-- HRTA SHIELD - COMPLETE DATABASE SCHEMA (ALL TABLES, RLS, INDEXES & TRIGGERS)
-- Standard: Enterprise Grade / Zero-Trust Self-Hostable Schema
-- ====================================================================

-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. STUDENTS TABLE
CREATE TABLE IF NOT EXISTS public.students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE,
    phone TEXT,
    password_hash TEXT,
    course TEXT,
    branch TEXT,
    semester TEXT,
    roll_no TEXT,
    avatar_url TEXT,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended', 'locked')),
    security_pin TEXT,
    failed_login_attempts INT DEFAULT 0,
    lockout_until TIMESTAMPTZ,
    face_encoding JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. ADMINS TABLE
CREATE TABLE IF NOT EXISTS public.admins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT UNIQUE,
    password_hash TEXT,
    full_name TEXT,
    email TEXT UNIQUE,
    role TEXT DEFAULT 'admin' CHECK (role IN ('super_admin', 'superadmin', 'admin', 'proctor')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. EXAMS TABLE
CREATE TABLE IF NOT EXISTS public.exams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    subject TEXT,
    description TEXT,
    duration_minutes INT NOT NULL DEFAULT 60,
    total_marks INT DEFAULT 100,
    passing_marks INT DEFAULT 40,
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived', 'closed')),
    access_code TEXT,
    questions_count INT DEFAULT 0,
    proctoring_settings JSONB DEFAULT '{"camera": true, "microphone": true, "fullscreen": true, "tab_switch_limit": 3}'::jsonb,
    created_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. QUESTIONS TABLE
CREATE TABLE IF NOT EXISTS public.questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    question_text TEXT NOT NULL,
    question_type TEXT DEFAULT 'mcq' CHECK (question_type IN ('mcq', 'tf', 'descriptive', 'short')),
    options JSONB,
    correct_answer TEXT,
    marks INT DEFAULT 1,
    order_index INT DEFAULT 0,
    explanation TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. EXAM RESULTS TABLE
CREATE TABLE IF NOT EXISTS public.exam_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    score NUMERIC DEFAULT 0,
    total_marks NUMERIC DEFAULT 0,
    percentage NUMERIC DEFAULT 0,
    status TEXT DEFAULT 'submitted' CHECK (status IN ('in_progress', 'submitted', 'completed', 'flagged', 'evaluated')),
    answers JSONB DEFAULT '{}'::jsonb,
    proctoring_logs JSONB DEFAULT '[]'::jsonb,
    proctoring_flags JSONB DEFAULT '[]'::jsonb,
    warning_count INT DEFAULT 0,
    started_at TIMESTAMPTZ DEFAULT NOW(),
    submitted_at TIMESTAMPTZ DEFAULT NOW(),
    feedback TEXT,
    reviewed_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ
);

-- 6. PERSONAL ASSIGNMENTS TABLE
CREATE TABLE IF NOT EXISTS public.personal_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    custom_start_time TIMESTAMPTZ,
    custom_end_time TIMESTAMPTZ,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired', 'revoked')),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. EXAM LATE REQUESTS TABLE
CREATE TABLE IF NOT EXISTS public.exam_late_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    admin_notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. PROCTOR LOCKS TABLE
CREATE TABLE IF NOT EXISTS public.proctor_locks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    reason TEXT,
    locked_at TIMESTAMPTZ DEFAULT NOW(),
    is_locked BOOLEAN DEFAULT true,
    unlocked_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    unlocked_at TIMESTAMPTZ
);

-- 9. TASKS TABLE
CREATE TABLE IF NOT EXISTS public.tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    due_date TIMESTAMPTZ,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
    priority TEXT DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    is_shared BOOLEAN DEFAULT false,
    share_code TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. STUDY MATERIALS TABLE
CREATE TABLE IF NOT EXISTS public.study_materials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    subject TEXT,
    description TEXT,
    file_url TEXT NOT NULL,
    file_type TEXT,
    uploaded_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 11. MESSAGES TABLE
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id UUID NOT NULL,
    sender_type TEXT CHECK (sender_type IN ('student', 'admin')),
    receiver_id UUID NOT NULL,
    receiver_type TEXT CHECK (receiver_type IN ('student', 'admin')),
    message TEXT NOT NULL,
    is_read BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 12. SUPPORT TICKETS TABLE
CREATE TABLE IF NOT EXISTS public.support_tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
    priority TEXT DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
    response TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 13. ANNOUNCEMENTS TABLE
CREATE TABLE IF NOT EXISTS public.announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    priority TEXT DEFAULT 'normal' CHECK (priority IN ('normal', 'important', 'high', 'urgent')),
    pinned BOOLEAN DEFAULT false,
    created_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 14. CERTIFICATES TABLE
CREATE TABLE IF NOT EXISTS public.certificates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    certificate_id TEXT UNIQUE NOT NULL,
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
    exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    percentage NUMERIC NOT NULL,
    rank INT,
    issue_date TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 15. FIREWALL RULES TABLE
CREATE TABLE IF NOT EXISTS public.firewall_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ip_address TEXT UNIQUE NOT NULL,
    is_blocked BOOLEAN DEFAULT true,
    reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 16. SIGNED AUDIT LOGS TABLE (Cryptographic Chaining)
CREATE TABLE IF NOT EXISTS public.signed_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type TEXT NOT NULL,
    description TEXT NOT NULL,
    user_id UUID,
    ip_address TEXT,
    user_agent TEXT,
    previous_signature TEXT,
    signature TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Audit Log Immutability Trigger
CREATE OR REPLACE FUNCTION prevent_audit_log_modification()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Audit logs are cryptographically chained and immutable.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_audit_modification ON public.signed_audit_logs;
CREATE TRIGGER trg_prevent_audit_modification
BEFORE UPDATE OR DELETE ON public.signed_audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_modification();

-- 17. INTRUSION ALERTS TABLE
CREATE TABLE IF NOT EXISTS public.intrusion_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    alert_type TEXT NOT NULL,
    description TEXT NOT NULL,
    ip_address TEXT,
    metadata JSONB,
    resolved BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- 18. SESSION ACTIVITY TABLE
CREATE TABLE IF NOT EXISTS public.session_activity (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID,
    refresh_token_hash TEXT NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    device_info JSONB,
    is_revoked BOOLEAN DEFAULT false,
    expires_at TIMESTAMPTZ NOT NULL,
    last_active TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 19. REVOKED TOKENS TABLE
CREATE TABLE IF NOT EXISTS public.revoked_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_id TEXT NOT NULL UNIQUE,
    user_id TEXT,
    revoked_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

-- 20. PERSISTENT OTPS TABLE
CREATE TABLE IF NOT EXISTS public.persistent_otps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INT DEFAULT 0
);

-- Cleanup function for expired security tokens & OTPs
CREATE OR REPLACE FUNCTION public.clean_expired_security_tokens()
RETURNS void AS $$
BEGIN
    DELETE FROM public.revoked_tokens WHERE expires_at < NOW();
    DELETE FROM public.persistent_otps WHERE expires_at < NOW();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ====================================================================
-- INDEXES FOR HIGH PERFORMANCE & FAST LOOKUPS
-- ====================================================================
CREATE INDEX IF NOT EXISTS idx_students_app_id ON public.students(application_id);
CREATE INDEX IF NOT EXISTS idx_students_email ON public.students(email);
CREATE INDEX IF NOT EXISTS idx_questions_exam_id ON public.questions(exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_results_exam_student ON public.exam_results(exam_id, student_id);
CREATE INDEX IF NOT EXISTS idx_personal_assignments_student ON public.personal_assignments(student_id);
CREATE INDEX IF NOT EXISTS idx_tasks_student ON public.tasks(student_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_student ON public.support_tickets(student_id);
CREATE INDEX IF NOT EXISTS idx_messages_sender_receiver ON public.messages(sender_id, receiver_id);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_token_id ON public.revoked_tokens(token_id);
CREATE INDEX IF NOT EXISTS idx_persistent_otps_email ON public.persistent_otps(email);
CREATE INDEX IF NOT EXISTS idx_firewall_rules_ip ON public.firewall_rules(ip_address);

-- ====================================================================
-- ROW LEVEL SECURITY (RLS) ENABLEMENT
-- ====================================================================
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_late_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proctor_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firewall_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signed_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intrusion_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revoked_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.persistent_otps ENABLE ROW LEVEL SECURITY;

-- ====================================================================
-- RLS POLICIES (SERVICE ROLE FULL ACCESS & PEAK SECURITY RULES)
-- ====================================================================
DO $$ 
DECLARE
    tbl text;
BEGIN
    FOR tbl IN 
        SELECT table_name 
        FROM information_schema.tables 
        WHERE table_schema = 'public'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS "Service role full access on %I" ON public.%I', tbl, tbl);
        EXECUTE format('CREATE POLICY "Service role full access on %I" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)', tbl, tbl);
    END LOOP;
END $$;

-- Public Read for Published Exams & Announcements
DROP POLICY IF EXISTS "Public read access for published exams" ON public.exams;
CREATE POLICY "Public read access for published exams" ON public.exams FOR SELECT USING (status = 'published');

DROP POLICY IF EXISTS "Public read access for announcements" ON public.announcements;
CREATE POLICY "Public read access for announcements" ON public.announcements FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public read access for study materials" ON public.study_materials;
CREATE POLICY "Public read access for study materials" ON public.study_materials FOR SELECT USING (true);
