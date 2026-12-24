-- ==============================================================================
-- MIGRATION 54: APPEND-ONLY CANDIDATE CONSENT LEDGER (DPDP ACT / GDPR)
-- ==============================================================================
-- Records explicit affirmative pre-exam proctoring and privacy consent grants
-- and withdrawals with notice versioning, SHA-256 notice integrity digest,
-- itemized purpose map, minor/guardian attestation support, and DB-enforced
-- append-only immutability.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.candidate_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id TEXT NOT NULL,
  exam_id UUID NULL,
  notice_version TEXT NOT NULL,
  notice_sha256 TEXT NOT NULL,
  purposes JSONB NOT NULL,
  consent_action TEXT NOT NULL CHECK (consent_action IN ('GRANTED', 'WITHDRAWN')),
  is_minor BOOLEAN NOT NULL DEFAULT false,
  guardian_attestation JSONB NULL,
  ip_hash TEXT NULL,
  user_agent TEXT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidate_consents_student_recorded
  ON public.candidate_consents (student_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_candidate_consents_student_exam_recorded
  ON public.candidate_consents (student_id, exam_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_candidate_consents_notice_version
  ON public.candidate_consents (notice_version, recorded_at DESC);

-- Append-only immutability guard (blocks UPDATE, DELETE, and TRUNCATE)
CREATE OR REPLACE FUNCTION public.prevent_candidate_consent_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'candidate_consents is an append-only immutable consent ledger (operation blocked: %)', TG_OP;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_candidate_consent_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_candidate_consents_no_update_delete ON public.candidate_consents;
CREATE TRIGGER trg_candidate_consents_no_update_delete
  BEFORE UPDATE OR DELETE ON public.candidate_consents
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_candidate_consent_mutation();

DROP TRIGGER IF EXISTS trg_candidate_consents_no_truncate ON public.candidate_consents;
CREATE TRIGGER trg_candidate_consents_no_truncate
  BEFORE TRUNCATE ON public.candidate_consents
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_candidate_consent_mutation();

-- Strict Row-Level Security & privilege lockdown
ALTER TABLE public.candidate_consents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.candidate_consents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.candidate_consents TO service_role;

DROP POLICY IF EXISTS "service_role_select_candidate_consents" ON public.candidate_consents;
CREATE POLICY "service_role_select_candidate_consents"
  ON public.candidate_consents
  FOR SELECT
  TO service_role
  USING (true);

DROP POLICY IF EXISTS "service_role_insert_candidate_consents" ON public.candidate_consents;
CREATE POLICY "service_role_insert_candidate_consents"
  ON public.candidate_consents
  FOR INSERT
  TO service_role
  WITH CHECK (true);

COMMENT ON TABLE public.candidate_consents IS
  'Append-only privacy & proctoring consent ledger enforcing DPDP Act / GDPR affirmative consent and withdrawal auditability.';
