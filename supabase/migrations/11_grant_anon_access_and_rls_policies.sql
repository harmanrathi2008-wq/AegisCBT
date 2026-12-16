-- Migration: 11_grant_anon_access_and_rls_policies.sql
-- Enables RLS with permissive access policies for anon & authenticated roles across HRTA tables

-- 1. Students Table
ALTER TABLE IF EXISTS public.students ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon select students" ON public.students;
DROP POLICY IF EXISTS "Allow anon insert students" ON public.students;
DROP POLICY IF EXISTS "Allow anon update students" ON public.students;

CREATE POLICY "Allow anon select students" ON public.students FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Allow anon insert students" ON public.students FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "Allow anon update students" ON public.students FOR UPDATE TO anon, authenticated USING (true);

GRANT SELECT, INSERT, UPDATE ON public.students TO anon, authenticated;

-- 2. Admins Table
ALTER TABLE IF EXISTS public.admins ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon select admins" ON public.admins;
CREATE POLICY "Allow anon select admins" ON public.admins FOR SELECT TO anon, authenticated USING (true);
GRANT SELECT ON public.admins TO anon, authenticated;

-- 3. Exams Table
ALTER TABLE IF EXISTS public.exams ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon select exams" ON public.exams;
DROP POLICY IF EXISTS "Allow anon all exams" ON public.exams;

CREATE POLICY "Allow anon select exams" ON public.exams FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Allow anon all exams" ON public.exams FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.exams TO anon, authenticated;

-- 4. Questions Table
ALTER TABLE IF EXISTS public.questions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon select questions" ON public.questions;
CREATE POLICY "Allow anon select questions" ON public.questions FOR SELECT TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.questions TO anon, authenticated;

-- 5. Exam Results Table
ALTER TABLE IF EXISTS public.exam_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon select exam_results" ON public.exam_results;
DROP POLICY IF EXISTS "Allow anon all exam_results" ON public.exam_results;

CREATE POLICY "Allow anon select exam_results" ON public.exam_results FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Allow anon all exam_results" ON public.exam_results FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.exam_results TO anon, authenticated;

-- 6. Tasks Table
ALTER TABLE IF EXISTS public.tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon select tasks" ON public.tasks;
DROP POLICY IF EXISTS "Allow anon all tasks" ON public.tasks;

CREATE POLICY "Allow anon select tasks" ON public.tasks FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Allow anon all tasks" ON public.tasks FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tasks TO anon, authenticated;

-- 7. Announcements Table
ALTER TABLE IF EXISTS public.announcements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon select announcements" ON public.announcements;
CREATE POLICY "Allow anon select announcements" ON public.announcements FOR SELECT TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.announcements TO anon, authenticated;

-- 8. Messages Table
ALTER TABLE IF EXISTS public.messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon select messages" ON public.messages;
DROP POLICY IF EXISTS "Allow anon all messages" ON public.messages;

CREATE POLICY "Allow anon select messages" ON public.messages FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Allow anon all messages" ON public.messages FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.messages TO anon, authenticated;

-- 9. Personal Assignments Table
ALTER TABLE IF EXISTS public.personal_assignments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon all personal_assignments" ON public.personal_assignments;
CREATE POLICY "Allow anon all personal_assignments" ON public.personal_assignments FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.personal_assignments TO anon, authenticated;

-- 10. Exam Late Requests Table
ALTER TABLE IF EXISTS public.exam_late_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon all exam_late_requests" ON public.exam_late_requests;
CREATE POLICY "Allow anon all exam_late_requests" ON public.exam_late_requests FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.exam_late_requests TO anon, authenticated;

-- 11. Support Tickets Table
ALTER TABLE IF EXISTS public.support_tickets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon all support_tickets" ON public.support_tickets;
CREATE POLICY "Allow anon all support_tickets" ON public.support_tickets FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_tickets TO anon, authenticated;

-- 12. AI Chats / Conversations Tables
ALTER TABLE IF EXISTS public.ai_chats ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon all ai_chats" ON public.ai_chats;
CREATE POLICY "Allow anon all ai_chats" ON public.ai_chats FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_chats TO anon, authenticated;

ALTER TABLE IF EXISTS public.ai_conversations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon all ai_conversations" ON public.ai_conversations;
CREATE POLICY "Allow anon all ai_conversations" ON public.ai_conversations FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_conversations TO anon, authenticated;

ALTER TABLE IF EXISTS public.ai_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow anon all ai_messages" ON public.ai_messages;
CREATE POLICY "Allow anon all ai_messages" ON public.ai_messages FOR ALL TO anon, authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_messages TO anon, authenticated;
