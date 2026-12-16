-- ============================================================================
-- MIGRATION 42: Security Audit Hardening (Private Batches & Index Optimization)
-- ============================================================================
-- 1. Persists `visibility` ('public' | 'private') on public.batches so private
--    join-code / admin-only cohorts are hidden from public/student catalogs.
-- 2. Adds index for active public catalog queries.
-- ============================================================================

ALTER TABLE public.batches
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'public';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'batches_visibility_valid') THEN
    ALTER TABLE public.batches
      ADD CONSTRAINT batches_visibility_valid CHECK (visibility IN ('public', 'private'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_batches_status_visibility
  ON public.batches (status, visibility, created_at DESC);
