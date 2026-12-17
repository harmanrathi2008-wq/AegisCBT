-- ============================================================================
-- Migration 48: Complete Production & Open-Source Self-Host Schema Parity
-- Idempotently reconciles missing baseline columns, view columns, tables,
-- and ON CONFLICT unique constraints required by server.js and backend routes.
-- Safe to run repeatedly on both existing deployments and fresh installs.
-- ============================================================================

BEGIN;

-- 1. Ensure `public.exams` has all runtime schedule, scoring, randomization & proctor columns
ALTER TABLE IF EXISTS public.exams
  ADD COLUMN IF NOT EXISTS start_datetime TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS end_datetime TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lifetime_access BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS exam_type TEXT DEFAULT 'real',
  ADD COLUMN IF NOT EXISTS correct_marks NUMERIC DEFAULT 4,
  ADD COLUMN IF NOT EXISTS negative_marks NUMERIC DEFAULT 1,
  ADD COLUMN IF NOT EXISTS passing_percentage NUMERIC DEFAULT 33,
  ADD COLUMN IF NOT EXISTS max_attempts INT DEFAULT 1,
  ADD COLUMN IF NOT EXISTS instructions TEXT,
  ADD COLUMN IF NOT EXISTS secret_code TEXT,
  ADD COLUMN IF NOT EXISTS batch_ids JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS randomize_questions BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS randomize_options BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS shuffle_within_sections BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS shuffle_questions BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS shuffle_options BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS proctoring_settings JSONB DEFAULT '{"camera": true, "microphone": true, "fullscreen": true, "tab_switch_limit": 3}'::jsonb,
  ADD COLUMN IF NOT EXISTS enable_proctoring BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_ai_proctoring BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS strict_mode BOOLEAN DEFAULT true;

UPDATE public.exams
SET
  start_datetime = COALESCE(start_datetime, start_time),
  end_datetime = COALESCE(end_datetime, end_time)
WHERE (start_datetime IS NULL AND start_time IS NOT NULL)
   OR (end_datetime IS NULL AND end_time IS NOT NULL);

-- Keep `public.published_exams` aligned with student roster views while excluding secret_code/access_code
DROP VIEW IF EXISTS public.published_exams;
CREATE VIEW public.published_exams
WITH (security_barrier = true, security_invoker = true) AS
SELECT
  id,
  title,
  subject,
  description,
  exam_type,
  duration_minutes,
  total_marks,
  correct_marks,
  negative_marks,
  passing_marks,
  passing_percentage,
  start_time,
  end_time,
  start_datetime,
  end_datetime,
  lifetime_access,
  enable_proctoring,
  enable_ai_proctoring,
  strict_mode,
  status,
  questions_count,
  access_mode,
  class_category,
  created_at,
  updated_at
FROM public.exams
WHERE status = 'published';

REVOKE ALL ON TABLE public.published_exams FROM anon, authenticated;
GRANT SELECT ON TABLE public.published_exams TO service_role;

-- 2. Reconcile `public.admins` columns required for fail-closed TOTP MFA & display
ALTER TABLE IF EXISTS public.admins
  ADD COLUMN IF NOT EXISTS name TEXT,
  ADD COLUMN IF NOT EXISTS mfa_secret TEXT,
  ADD COLUMN IF NOT EXISTS totp_secret TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active';

-- 3. Reconcile `public.students` profile/document/streak columns
ALTER TABLE IF EXISTS public.students
  ADD COLUMN IF NOT EXISTS id_card_url TEXT,
  ADD COLUMN IF NOT EXISTS study_streak INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS snapshot_url TEXT,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

-- 4. Reconcile `public.exam_results` completion/time fields
ALTER TABLE IF EXISTS public.exam_results
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS time_spent JSONB DEFAULT '{}'::jsonb;

-- 5. Reconcile `public.personal_assignments` columns + (student_id, exam_id) UNIQUE constraint for upserts
ALTER TABLE IF EXISTS public.personal_assignments
  ADD COLUMN IF NOT EXISTS assigned_by TEXT,
  ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS custom_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS custom_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS note TEXT,
  ADD COLUMN IF NOT EXISTS direct_access BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS bypass_secret_code BOOLEAN DEFAULT false;

DO $$
BEGIN
  IF to_regclass('public.personal_assignments') IS NOT NULL THEN
    DELETE FROM public.personal_assignments a
    USING public.personal_assignments b
    WHERE a.ctid < b.ctid
      AND a.student_id = b.student_id
      AND a.exam_id = b.exam_id;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_personal_assignments_student_exam
      ON public.personal_assignments (student_id, exam_id);
  END IF;
END $$;

-- 6. Reconcile `public.proctor_locks` columns + (student_id, exam_id) UNIQUE constraint for upserts
ALTER TABLE IF EXISTS public.proctor_locks
  ADD COLUMN IF NOT EXISTS exam_result_id UUID,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'review_flagged',
  ADD COLUMN IF NOT EXISTS violation_type TEXT,
  ADD COLUMN IF NOT EXISTS snapshot_url TEXT,
  ADD COLUMN IF NOT EXISTS admin_notes TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

DO $$
BEGIN
  IF to_regclass('public.proctor_locks') IS NOT NULL THEN
    DELETE FROM public.proctor_locks a
    USING public.proctor_locks b
    WHERE a.ctid < b.ctid
      AND a.student_id = b.student_id
      AND a.exam_id = b.exam_id;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_proctor_locks_student_exam
      ON public.proctor_locks (student_id, exam_id);
  END IF;
END $$;

-- 7. Reconcile `public.messages` columns & nullability for student support inbox
DO $$
BEGIN
  IF to_regclass('public.messages') IS NOT NULL THEN
    ALTER TABLE public.messages ALTER COLUMN sender_id DROP NOT NULL;
    ALTER TABLE public.messages ALTER COLUMN receiver_id DROP NOT NULL;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

ALTER TABLE IF EXISTS public.messages
  ADD COLUMN IF NOT EXISTS student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS student_email TEXT,
  ADD COLUMN IF NOT EXISTS sender TEXT DEFAULT 'student',
  ADD COLUMN IF NOT EXISTS reply TEXT,
  ADD COLUMN IF NOT EXISTS is_urgent BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'unread';

CREATE INDEX IF NOT EXISTS idx_messages_student_created
  ON public.messages (student_id, created_at);

-- 8. Ensure `public.audit_logs` table exists with full schema & strict service_role RLS
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT,
  user_role TEXT,
  display_name TEXT,
  action TEXT NOT NULL,
  details JSONB DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE IF EXISTS public.audit_logs
  ADD COLUMN IF NOT EXISTS user_role TEXT,
  ADD COLUMN IF NOT EXISTS display_name TEXT,
  ADD COLUMN IF NOT EXISTS details JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS ip_address TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE IF EXISTS public.audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Service Role Full Access - audit_logs" ON public.audit_logs;
CREATE POLICY "Service Role Full Access - audit_logs"
  ON public.audit_logs FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 9. Reconcile `public.student_policy_overrides` columns queried by accessPolicyService.js
ALTER TABLE IF EXISTS public.student_policy_overrides
  ADD COLUMN IF NOT EXISTS exams_enabled BOOLEAN,
  ADD COLUMN IF NOT EXISTS assignments_enabled BOOLEAN,
  ADD COLUMN IF NOT EXISTS study_materials_enabled BOOLEAN,
  ADD COLUMN IF NOT EXISTS proctoring_strictness TEXT,
  ADD COLUMN IF NOT EXISTS advanced_access BOOLEAN;

-- 10. Reconcile `public.firewall_rules` metadata columns
ALTER TABLE IF EXISTS public.firewall_rules
  ADD COLUMN IF NOT EXISTS is_vpn BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS country TEXT,
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS isp TEXT,
  ADD COLUMN IF NOT EXISTS blocked_by TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- 11. Ensure `public.batch_students` join table exists with UNIQUE (batch_id, student_id)
CREATE TABLE IF NOT EXISTS public.batch_students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (batch_id, student_id)
);

ALTER TABLE IF EXISTS public.batch_students ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.batch_students FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Service Role Full Access - batch_students" ON public.batch_students;
CREATE POLICY "Service Role Full Access - batch_students"
  ON public.batch_students FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 12. Ensure `public.login_logs` exists with heartbeat & geo columns + service_role RLS
CREATE TABLE IF NOT EXISTS public.login_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT,
  user_role TEXT,
  display_name TEXT,
  ip_address TEXT,
  location TEXT,
  login_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  last_activity_at TIMESTAMPTZ DEFAULT NOW(),
  session_duration_seconds INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE IF EXISTS public.login_logs
  ADD COLUMN IF NOT EXISTS user_role TEXT,
  ADD COLUMN IF NOT EXISTS display_name TEXT,
  ADD COLUMN IF NOT EXISTS ip_address TEXT,
  ADD COLUMN IF NOT EXISTS location TEXT,
  ADD COLUMN IF NOT EXISTS login_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS session_duration_seconds INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_login_logs_login_at ON public.login_logs (login_at DESC);
ALTER TABLE IF EXISTS public.login_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.login_logs FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Service Role Full Access - login_logs" ON public.login_logs;
CREATE POLICY "Service Role Full Access - login_logs"
  ON public.login_logs FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 13. Ensure `public.mail_logs` exists with dispatch telemetry columns + service_role RLS
CREATE TABLE IF NOT EXISTS public.mail_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient TEXT NOT NULL,
  subject TEXT,
  status TEXT DEFAULT 'SENT',
  provider TEXT,
  error_details TEXT,
  sent_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE IF EXISTS public.mail_logs
  ADD COLUMN IF NOT EXISTS subject TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'SENT',
  ADD COLUMN IF NOT EXISTS provider TEXT,
  ADD COLUMN IF NOT EXISTS error_details TEXT,
  ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_mail_logs_sent_at ON public.mail_logs (sent_at DESC);
ALTER TABLE IF EXISTS public.mail_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mail_logs FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Service Role Full Access - mail_logs" ON public.mail_logs;
CREATE POLICY "Service Role Full Access - mail_logs"
  ON public.mail_logs FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 14. Reconcile `public.intrusion_alerts` resolution columns used by /api/admin/intrusion-alerts/resolve
ALTER TABLE IF EXISTS public.intrusion_alerts
  ADD COLUMN IF NOT EXISTS is_resolved BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS resolved_by TEXT,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

COMMIT;
