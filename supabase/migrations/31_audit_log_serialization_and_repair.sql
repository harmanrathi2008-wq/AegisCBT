-- Migration 31: Cryptographic Audit Log Serialization, Key Epoch & Maintenance Repair Functions
-- =========================================================================================

-- 1. Ensure key_version column exists on public.signed_audit_logs
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
          AND table_name = 'signed_audit_logs' 
          AND column_name = 'key_version'
    ) THEN
        ALTER TABLE public.signed_audit_logs ADD COLUMN key_version TEXT DEFAULT 'v1';
    END IF;
END $$;

-- 2. Update Immutability Trigger to allow maintenance operations when explicitly flagged in session
CREATE OR REPLACE FUNCTION public.prevent_audit_log_modification()
RETURNS TRIGGER AS $$
BEGIN
    -- Allow maintenance operations when explicitly enabled in local transaction session
    IF current_setting('hrta.allow_audit_maintenance', true) = 'on' THEN
        IF (TG_OP = 'DELETE') THEN
            RETURN OLD;
        ELSE
            RETURN NEW;
        END IF;
    END IF;

    RAISE EXCEPTION 'Audit logs are cryptographically chained and immutable.';
END;
$$ LANGUAGE plpgsql;

-- Re-attach trigger
DROP TRIGGER IF EXISTS trg_prevent_audit_modification ON public.signed_audit_logs;
CREATE TRIGGER trg_prevent_audit_modification
BEFORE UPDATE OR DELETE ON public.signed_audit_logs
FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_modification();

-- 3. Stored Procedure: Truncate and Reset Signed Audit Logs
-- Used when starting fresh from index 1 after secret rotation
CREATE OR REPLACE FUNCTION public.truncate_and_reset_signed_audit_logs()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    -- Disable trigger temporarily for maintenance
    ALTER TABLE public.signed_audit_logs DISABLE TRIGGER trg_prevent_audit_modification;

    -- Truncate historical records
    TRUNCATE TABLE public.signed_audit_logs;

    -- Re-enable trigger
    ALTER TABLE public.signed_audit_logs ENABLE TRIGGER trg_prevent_audit_modification;

    RETURN jsonb_build_object(
        'success', true,
        'message', 'signed_audit_logs table cleared successfully. Ready for genesis block.'
    );
END;
$$;

-- 4. Stored Procedure: Batch Re-Sign Audit Logs
-- Updates previous_signature and signature for existing records during key rotation migration
CREATE OR REPLACE FUNCTION public.batch_update_signed_audit_logs(records jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    rec jsonb;
    updated_count int := 0;
BEGIN
    -- Enable maintenance session setting for the transaction
    PERFORM set_config('hrta.allow_audit_maintenance', 'on', true);

    FOR rec IN SELECT * FROM jsonb_array_elements(records)
    LOOP
        UPDATE public.signed_audit_logs
        SET 
            previous_signature = rec->>'previous_signature',
            signature = rec->>'signature',
            key_version = COALESCE(rec->>'key_version', 'v2')
        WHERE id = (rec->>'id')::uuid;

        updated_count := updated_count + 1;
    END LOOP;

    -- Reset maintenance session setting
    PERFORM set_config('hrta.allow_audit_maintenance', 'off', true);

    RETURN jsonb_build_object(
        'success', true,
        'updated_count', updated_count
    );
END;
$$;

-- Grant execution permissions to service_role
GRANT EXECUTE ON FUNCTION public.truncate_and_reset_signed_audit_logs() TO service_role;
GRANT EXECUTE ON FUNCTION public.batch_update_signed_audit_logs(jsonb) TO service_role;
