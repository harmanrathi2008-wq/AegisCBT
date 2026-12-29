-- ==============================================================================
-- AegisCBT — Migration 39: Append-Only Hash-Chained Audit Log Immutability
-- ==============================================================================
-- Closes the app-role rewrite bypass introduced in Migration 31:
--  1. Adds deterministic SHA-256 hash-chain columns (`seq_num`, `prev_hash`, `entry_hash`)
--     to `public.signed_audit_logs` alongside the HMAC `signature`.
--  2. Replaces `prevent_audit_log_modification()` so UPDATE, DELETE, and TRUNCATE are
--     UNCONDITIONALLY blocked — removing the `hrta.allow_audit_maintenance` session bypass.
--  3. Revokes EXECUTE on `truncate_and_reset_signed_audit_logs()` and
--     `batch_update_signed_audit_logs(jsonb)` from `service_role`, `authenticated`, `anon`, and PUBLIC.
--  4. Replaces `service_role` FOR ALL policy with append-only INSERT + SELECT policies,
--     so the application role can append and audit-verify logs but cannot rewrite or delete them.
--  5. Creates an append-only `public.signed_audit_checkpoints` table to anchor chain heads.

-- 1. Add SHA-256 hash-chain columns idempotently
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'signed_audit_logs' AND column_name = 'seq_num'
    ) THEN
        ALTER TABLE public.signed_audit_logs ADD COLUMN seq_num BIGSERIAL UNIQUE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'signed_audit_logs' AND column_name = 'prev_hash'
    ) THEN
        ALTER TABLE public.signed_audit_logs ADD COLUMN prev_hash TEXT DEFAULT '';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'signed_audit_logs' AND column_name = 'entry_hash'
    ) THEN
        ALTER TABLE public.signed_audit_logs ADD COLUMN entry_hash TEXT;
    END IF;
END $$;

-- 2. Unconditional Immutability Trigger (NO session-variable bypass)
CREATE OR REPLACE FUNCTION public.prevent_audit_log_modification()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Audit logs are strictly append-only and hash-chained; % is prohibited.', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_audit_modification ON public.signed_audit_logs;
CREATE TRIGGER trg_prevent_audit_modification
BEFORE UPDATE OR DELETE ON public.signed_audit_logs
FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_modification();

DROP TRIGGER IF EXISTS trg_prevent_audit_truncate ON public.signed_audit_logs;
CREATE TRIGGER trg_prevent_audit_truncate
BEFORE TRUNCATE ON public.signed_audit_logs
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_audit_log_modification();

-- 3. Revoke destructive maintenance RPCs from all application-reachable roles
REVOKE ALL ON FUNCTION public.truncate_and_reset_signed_audit_logs() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.batch_update_signed_audit_logs(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- 4. Enforce append-only RLS policies on signed_audit_logs (INSERT + SELECT only)
ALTER TABLE public.signed_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow service role full access on signed_audit_logs" ON public.signed_audit_logs;
DROP POLICY IF EXISTS "Allow service role append-only insert on signed_audit_logs" ON public.signed_audit_logs;
DROP POLICY IF EXISTS "Allow service role read on signed_audit_logs" ON public.signed_audit_logs;

CREATE POLICY "Allow service role append-only insert on signed_audit_logs"
ON public.signed_audit_logs
FOR INSERT
TO service_role
WITH CHECK (true);

DROP POLICY IF EXISTS "Allow service role read on signed_audit_logs" ON public.signed_audit_logs;
CREATE POLICY "Allow service role read on signed_audit_logs"
ON public.signed_audit_logs
FOR SELECT
TO service_role
USING (true);

-- Explicitly revoke UPDATE/DELETE/TRUNCATE table privileges from non-owner roles
REVOKE UPDATE, DELETE, TRUNCATE ON public.signed_audit_logs FROM PUBLIC, anon, authenticated, service_role;

-- 5. Append-only Audit Chain Checkpoints (for periodic external anchoring)
CREATE TABLE IF NOT EXISTS public.signed_audit_checkpoints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    last_seq_num BIGINT NOT NULL,
    head_entry_hash TEXT NOT NULL,
    head_signature TEXT NOT NULL,
    record_count BIGINT NOT NULL DEFAULT 0,
    external_anchor_ref TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL
);

ALTER TABLE public.signed_audit_checkpoints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow service role append-only insert on signed_audit_checkpoints" ON public.signed_audit_checkpoints;
CREATE POLICY "Allow service role append-only insert on signed_audit_checkpoints"
ON public.signed_audit_checkpoints FOR INSERT TO service_role WITH CHECK (true);

DROP POLICY IF EXISTS "Allow service role read on signed_audit_checkpoints" ON public.signed_audit_checkpoints;
CREATE POLICY "Allow service role read on signed_audit_checkpoints"
ON public.signed_audit_checkpoints FOR SELECT TO service_role USING (true);

REVOKE UPDATE, DELETE, TRUNCATE ON public.signed_audit_checkpoints FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_prevent_checkpoint_modification ON public.signed_audit_checkpoints;
CREATE TRIGGER trg_prevent_checkpoint_modification
BEFORE UPDATE OR DELETE ON public.signed_audit_checkpoints
FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_modification();

DROP TRIGGER IF EXISTS trg_prevent_checkpoint_truncate ON public.signed_audit_checkpoints;
CREATE TRIGGER trg_prevent_checkpoint_truncate
BEFORE TRUNCATE ON public.signed_audit_checkpoints
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_audit_log_modification();
