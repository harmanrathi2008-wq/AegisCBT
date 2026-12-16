-- ==============================================================================
-- HRTA PORTAL — MIGRATION 26: COMPLETE STUDENT OPERATIONS & ACCESS CONTROL
-- Zero Data Loss / Durable Rate Limiting / Notification Outbox / Zero-Trust RLS
-- ==============================================================================

BEGIN;

-- 1. ADMIN ROLE CONSTRAINT CORRECTION
-- Safely drop existing role check constraints on admins and normalize to permit both 'superadmin' and 'super_admin'
DO $$
DECLARE
    c_name TEXT;
BEGIN
    FOR c_name IN 
        SELECT conname 
        FROM pg_constraint 
        WHERE conrelid = 'public.admins'::regclass 
          AND contype = 'c' 
          AND pg_get_constraintdef(oid) ILIKE '%role%'
    LOOP
        EXECUTE format('ALTER TABLE public.admins DROP CONSTRAINT IF EXISTS %I;', c_name);
    END LOOP;
END $$;

ALTER TABLE public.admins ADD CONSTRAINT admins_role_check 
  CHECK (role IN ('superadmin', 'super_admin', 'admin', 'proctor'));

-- 2. EXTEND BATCHES TABLE WITH BATCH TYPE
ALTER TABLE public.batches 
  ADD COLUMN IF NOT EXISTS batch_type TEXT DEFAULT 'NORMAL';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint 
        WHERE conrelid = 'public.batches'::regclass 
          AND contype = 'c' 
          AND conname = 'batches_batch_type_check'
    ) THEN
        ALTER TABLE public.batches ADD CONSTRAINT batches_batch_type_check 
          CHECK (batch_type IN ('NORMAL', 'ADVANCED', 'ULTRA_ADVANCED'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_batches_type ON public.batches(batch_type);

-- 3. SHARED DURABLE RATE LIMITING (Horizontal Scaling Protection)
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
    key TEXT PRIMARY KEY,
    points INT NOT NULL DEFAULT 1,
    expire_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_expire ON public.rate_limit_buckets(expire_at);

-- Atomic sliding-window / token-bucket function
CREATE OR REPLACE FUNCTION public.check_rate_limit(
    p_key TEXT,
    p_max_points INT,
    p_window_seconds INT
) RETURNS JSONB AS $$
DECLARE
    v_now TIMESTAMPTZ := NOW();
    v_expire TIMESTAMPTZ := v_now + (p_window_seconds || ' seconds')::INTERVAL;
    v_record RECORD;
    v_allowed BOOLEAN;
    v_remaining INT;
BEGIN
    -- Purge expired counter for this key if past expiration
    DELETE FROM public.rate_limit_buckets WHERE key = p_key AND expire_at <= v_now;
    
    -- Insert new window or increment existing window atomically
    INSERT INTO public.rate_limit_buckets (key, points, expire_at)
    VALUES (p_key, 1, v_expire)
    ON CONFLICT (key) DO UPDATE
    SET points = rate_limit_buckets.points + 1
    RETURNING points, expire_at INTO v_record;
    
    IF v_record.points > p_max_points THEN
        v_allowed := false;
        v_remaining := 0;
    ELSE
        v_allowed := true;
        v_remaining := p_max_points - v_record.points;
    END IF;
    
    RETURN jsonb_build_object(
        'allowed', v_allowed,
        'points', v_record.points,
        'remaining', v_remaining,
        'reset_at', v_record.expire_at
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. DURABLE NOTIFICATION OUTBOX TABLE
CREATE TABLE IF NOT EXISTS public.notification_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_email TEXT NOT NULL,
    template_type TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'SENT', 'FAILED')),
    attempts INT NOT NULL DEFAULT 0,
    max_attempts INT NOT NULL DEFAULT 5,
    last_error TEXT,
    next_retry_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_queue 
  ON public.notification_outbox(status, next_retry_at) 
  WHERE status IN ('PENDING', 'FAILED');

-- 5. STUDENT APPLICATIONS TABLE
CREATE TABLE IF NOT EXISTS public.student_applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_no TEXT UNIQUE NOT NULL, -- Public Reference: e.g. HRTA-APP-2026-X7K2
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    date_of_birth DATE NOT NULL,
    gender TEXT,
    category TEXT,
    target_exam TEXT NOT NULL,
    current_class TEXT NOT NULL,
    school_or_college TEXT,
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    pincode TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    email_verified BOOLEAN DEFAULT false,
    reviewed_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    rejection_reason TEXT,
    assigned_batch_id UUID REFERENCES public.batches(id) ON DELETE SET NULL,
    created_student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_student_apps_status ON public.student_applications(status);
CREATE INDEX IF NOT EXISTS idx_student_apps_email ON public.student_applications(email);
CREATE INDEX IF NOT EXISTS idx_student_apps_app_no ON public.student_applications(application_no);
CREATE INDEX IF NOT EXISTS idx_student_apps_created_at ON public.student_applications(created_at DESC);

-- 6. GLOBAL SYSTEM POLICIES TABLE
CREATE TABLE IF NOT EXISTS public.system_policies (
    id TEXT PRIMARY KEY DEFAULT 'GLOBAL_DEFAULT',
    ai_chat_enabled BOOLEAN DEFAULT true NOT NULL,
    ai_daily_limit INT DEFAULT 50 NOT NULL,
    ai_hourly_limit INT DEFAULT 15 NOT NULL,
    ai_minute_limit INT DEFAULT 3 NOT NULL,
    exams_enabled BOOLEAN DEFAULT true NOT NULL,
    assignments_enabled BOOLEAN DEFAULT true NOT NULL,
    study_materials_enabled BOOLEAN DEFAULT true NOT NULL,
    proctoring_strictness TEXT DEFAULT 'standard' CHECK (proctoring_strictness IN ('standard', 'strict', 'relaxed')) NOT NULL,
    updated_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

INSERT INTO public.system_policies (id, ai_chat_enabled, ai_daily_limit, ai_hourly_limit, ai_minute_limit, exams_enabled, assignments_enabled, study_materials_enabled, proctoring_strictness)
VALUES ('GLOBAL_DEFAULT', true, 50, 15, 3, true, true, true, 'standard')
ON CONFLICT (id) DO NOTHING;

-- 7. BATCH POLICIES TABLE
CREATE TABLE IF NOT EXISTS public.batch_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE UNIQUE,
    ai_chat_enabled BOOLEAN DEFAULT true NOT NULL,
    ai_daily_limit INT DEFAULT 50 NOT NULL,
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

CREATE INDEX IF NOT EXISTS idx_batch_policies_batch_id ON public.batch_policies(batch_id);

-- 8. STUDENT POLICY OVERRIDES TABLE
CREATE TABLE IF NOT EXISTS public.student_policy_overrides (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE UNIQUE,
    ai_chat_enabled BOOLEAN,          -- NULL inherits from batch/global
    ai_daily_limit INT,              -- NULL inherits
    ai_hourly_limit INT,
    ai_minute_limit INT,
    exams_enabled BOOLEAN,
    assignments_enabled BOOLEAN,
    study_materials_enabled BOOLEAN,
    advanced_access BOOLEAN,
    notes TEXT,
    created_by UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_student_policy_overrides_student ON public.student_policy_overrides(student_id);

-- 9. PERSISTENT OTPS TABLE (Ensure and Extend)
CREATE TABLE IF NOT EXISTS public.persistent_otps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INT DEFAULT 0,
    purpose TEXT DEFAULT 'student_login',
    resend_count INT DEFAULT 0
);

ALTER TABLE public.persistent_otps
  ADD COLUMN IF NOT EXISTS purpose TEXT DEFAULT 'student_login',
  ADD COLUMN IF NOT EXISTS resend_count INT DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_persistent_otps_email ON public.persistent_otps(email);
CREATE INDEX IF NOT EXISTS idx_persistent_otps_purpose ON public.persistent_otps(purpose, email);

-- 10. ROW LEVEL SECURITY (RLS) LOCKDOWN
ALTER TABLE public.student_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_policy_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.persistent_otps ENABLE ROW LEVEL SECURITY;

-- Block direct browser access from anon, authenticated, and public roles
REVOKE ALL ON public.student_applications FROM anon, authenticated, public;
REVOKE ALL ON public.system_policies FROM anon, authenticated, public;
REVOKE ALL ON public.batch_policies FROM anon, authenticated, public;
REVOKE ALL ON public.student_policy_overrides FROM anon, authenticated, public;
REVOKE ALL ON public.notification_outbox FROM anon, authenticated, public;
REVOKE ALL ON public.rate_limit_buckets FROM anon, authenticated, public;
REVOKE ALL ON public.persistent_otps FROM anon, authenticated, public;

-- Grant execution permissions on check_rate_limit to service_role only
REVOKE ALL ON FUNCTION public.check_rate_limit(TEXT, INT, INT) FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INT, INT) TO service_role;

COMMIT;
