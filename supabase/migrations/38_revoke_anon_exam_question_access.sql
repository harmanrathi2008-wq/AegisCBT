-- HRTA Portal — Migration 38: Lock Down Direct PostgREST Access to Exams & Questions
-- Closes anonymous / client-side PostgREST scraping of exams, questions, options, and metadata.
-- All backend exam, question, and public exam list endpoints use supabaseAdmin (service_role),
-- which bypasses RLS safely after backend authorization, rate limiting, and answer-key scrubbing.

BEGIN;

-- 1. Drop permissive anon/authenticated policies created in earlier migrations
DROP POLICY IF EXISTS "anon_select_published_exams" ON public.exams;
DROP POLICY IF EXISTS "anon_select_published_questions" ON public.questions;

-- 2. Revoke direct SELECT access on exams, questions, and published views from anon/authenticated
REVOKE ALL ON TABLE public.exams FROM anon, authenticated;
REVOKE ALL ON TABLE public.questions FROM anon, authenticated;
REVOKE ALL ON TABLE public.published_exams FROM anon, authenticated;
REVOKE ALL ON TABLE public.published_questions FROM anon, authenticated;

-- 3. Ensure RLS remains enforced on base tables
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;

-- 4. Keep service_role operational grants intact for Express backend
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.exams TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.questions TO service_role;
GRANT SELECT ON TABLE public.published_exams, public.published_questions TO service_role;

COMMIT;
