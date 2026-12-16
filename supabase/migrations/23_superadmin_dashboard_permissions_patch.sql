-- Migration 23: Superadmin Dashboard & Portal Database Permissions & Grants Patch

-- 1. Grant table privileges on all administrative & candidate management tables to anon and authenticated roles
GRANT ALL ON TABLE public.students TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.exams TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.questions TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.exam_results TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.proctor_locks TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.support_tickets TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.audit_logs TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.signed_audit_logs TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.batches TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.batch_announcements TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.batch_study_materials TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.student_batch_enrollments TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.exam_late_requests TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.firewall_rules TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.mail_logs TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.personal_assignments TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.session_activity TO anon, authenticated, service_role;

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
