-- HRTA Portal: forward-only exam answer-key protection.
--
-- Migration 26 may already be applied in production. This migration does not
-- rewrite history; it removes the unsafe authenticated base-table grant that
-- could expose answer-key columns through PostgREST.
BEGIN;

REVOKE ALL PRIVILEGES ON TABLE public.questions FROM anon, authenticated;

DO $$
DECLARE
  policy_row RECORD;
BEGIN
  FOR policy_row IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'questions'
      AND (
        'anon' = ANY(roles)
        OR 'public' = ANY(roles)
        OR COALESCE(qual, '') IN ('true', '(true)')
        OR COALESCE(with_check, '') IN ('true', '(true)')
      )
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.questions',
      policy_row.policyname
    );
  END LOOP;
END
$$;

GRANT SELECT ON public.published_questions TO anon, authenticated;

COMMIT;
