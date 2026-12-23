-- Migration 23: Superadmin Dashboard & Portal Database Permissions & Grants Patch

-- 1. Grant table privileges on existing administrative & candidate management tables safely
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'students', 'exams', 'questions', 'exam_results', 'proctor_locks',
    'support_tickets', 'audit_logs', 'signed_audit_logs', 'batches',
    'batch_announcements', 'batch_study_materials', 'student_batch_enrollments',
    'exam_late_requests', 'firewall_rules', 'mail_logs', 'personal_assignments',
    'session_activity'
  ] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('GRANT ALL ON TABLE public.%I TO anon, authenticated, service_role', tbl);
    END IF;
  END LOOP;
END $$;

-- 2. Ensure RLS is enabled with permissive administrative fallback policies
ALTER TABLE public.proctor_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "proctor_locks_anon_select" ON public.proctor_locks;
CREATE POLICY "proctor_locks_anon_select" ON public.proctor_locks FOR SELECT USING (true);

DROP POLICY IF EXISTS "proctor_locks_anon_all" ON public.proctor_locks;
CREATE POLICY "proctor_locks_anon_all" ON public.proctor_locks FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "support_tickets_anon_select" ON public.support_tickets;
CREATE POLICY "support_tickets_anon_select" ON public.support_tickets FOR SELECT USING (true);

DROP POLICY IF EXISTS "support_tickets_anon_all" ON public.support_tickets;
CREATE POLICY "support_tickets_anon_all" ON public.support_tickets FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "students_anon_select" ON public.students;
CREATE POLICY "students_anon_select" ON public.students FOR SELECT USING (true);

DROP POLICY IF EXISTS "exams_anon_select" ON public.exams;
CREATE POLICY "exams_anon_select" ON public.exams FOR SELECT USING (true);

-- 3. Grant sequence usages
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
