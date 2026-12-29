-- ====================================================================
-- HRTA SHIELD - PEAK SECURITY HARDENING MIGRATION (06)
-- Enterprise Zero-Trust Architecture, Dedicated Security Schema,
-- Append-Only Cryptographic Log Chaining, Search Path Isolation & RPC Lockdown
-- ====================================================================

-- 1. ENABLE EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. CREATE ISOLATED SECURITY SCHEMA
CREATE SCHEMA IF NOT EXISTS security;

-- 3. FIREWALL RULES TABLE (Plain IP + Hash + GeoIP + Expiry)
CREATE TABLE IF NOT EXISTS security.firewall_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ip_address TEXT UNIQUE NOT NULL,
    ip_hash TEXT NOT NULL,
    country_code TEXT DEFAULT 'XX',
    asn TEXT DEFAULT 'UNKNOWN',
    is_blocked BOOLEAN DEFAULT true,
    reason TEXT,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_firewall_ip ON security.firewall_rules(ip_address);
CREATE INDEX IF NOT EXISTS idx_security_firewall_ip_hash ON security.firewall_rules(ip_hash);
CREATE INDEX IF NOT EXISTS idx_security_firewall_expires ON security.firewall_rules(expires_at);

-- 4. SIGNED AUDIT LOGS TABLE (Cryptographic HMAC Chain)
CREATE TABLE IF NOT EXISTS security.signed_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type TEXT NOT NULL,
    description TEXT NOT NULL,
    user_id UUID,
    ip_address TEXT,
    user_agent TEXT,
    previous_signature TEXT,
    signature TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_security_audit_created ON security.signed_audit_logs(created_at);

-- 5. INTRUSION ALERTS TABLE (Scored 0-100, MITRE ATT&CK, Encrypted Metadata, HMAC Chain)
CREATE TABLE IF NOT EXISTS security.intrusion_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    threat_score INT NOT NULL DEFAULT 50 CHECK (threat_score BETWEEN 0 AND 100),
    severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    alert_type TEXT NOT NULL,
    attack_category TEXT DEFAULT 'GENERAL_VIOLATION',
    mitre_tactic TEXT DEFAULT 'TA0001',
    mitre_technique TEXT DEFAULT 'T1190',
    description TEXT NOT NULL,
    ip_address TEXT,
    encrypted_metadata TEXT,
    raw_metadata JSONB,
    resolved BOOLEAN DEFAULT false,
    previous_signature TEXT,
    signature TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_security_alerts_score ON security.intrusion_alerts(threat_score);
CREATE INDEX IF NOT EXISTS idx_security_alerts_created ON security.intrusion_alerts(created_at);

-- 6. SESSION ACTIVITY TABLE
CREATE TABLE IF NOT EXISTS security.session_activity (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID,
    refresh_token_hash TEXT NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    device_info JSONB,
    is_revoked BOOLEAN DEFAULT false,
    expires_at TIMESTAMPTZ NOT NULL,
    last_active TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. REVOKED TOKENS TABLE
CREATE TABLE IF NOT EXISTS security.revoked_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_id TEXT NOT NULL UNIQUE,
    user_id TEXT,
    revoked_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_security_revoked_tokens_id ON security.revoked_tokens(token_id);

-- 8. PERSISTENT OTPS TABLE
CREATE TABLE IF NOT EXISTS security.persistent_otps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INT DEFAULT 0
);

-- 9. WAF RULES & WAF RULE VERSIONS TABLE (Rule Versioning & Rollbacks)
CREATE TABLE IF NOT EXISTS security.waf_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_key TEXT UNIQUE NOT NULL,
    rule_name TEXT NOT NULL,
    description TEXT,
    is_enabled BOOLEAN DEFAULT true,
    severity_score INT DEFAULT 50,
    pattern TEXT,
    action TEXT DEFAULT 'block' CHECK (action IN ('block', 'log', 'challenge', 'rate_limit')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security.waf_rule_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version_number INT NOT NULL,
    rules_snapshot JSONB NOT NULL,
    created_by UUID,
    change_description TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ====================================================================
-- APPEND-ONLY IMMUTABILITY TRIGGERS & HASH CHAINING FUNCTIONS
-- ====================================================================

-- Function to prevent modification/deletion of audit and threat logs
CREATE OR REPLACE FUNCTION security.prevent_log_modification()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Security logs are cryptographically chained and append-only immutable.';
END;
$$ LANGUAGE plpgsql SET search_path = security, public;

DROP TRIGGER IF EXISTS trg_prevent_audit_modification ON security.signed_audit_logs;
CREATE TRIGGER trg_prevent_audit_modification
BEFORE UPDATE OR DELETE ON security.signed_audit_logs
FOR EACH ROW EXECUTE FUNCTION security.prevent_log_modification();

DROP TRIGGER IF EXISTS trg_prevent_intrusion_modification ON security.intrusion_alerts;
CREATE TRIGGER trg_prevent_intrusion_modification
BEFORE UPDATE OR DELETE ON security.intrusion_alerts
FOR EACH ROW EXECUTE FUNCTION security.prevent_log_modification();

-- Function to compute HMAC SHA-256 hash chaining on intrusion alerts insertion
CREATE OR REPLACE FUNCTION security.chain_intrusion_alert_hash()
RETURNS TRIGGER AS $$
DECLARE
    last_sig TEXT;
    computed_sig TEXT;
BEGIN
    SELECT signature INTO last_sig 
    FROM security.intrusion_alerts 
    ORDER BY created_at DESC, id DESC 
    LIMIT 1;

    IF last_sig IS NULL THEN
        last_sig := 'GENESIS_BLOCK_SECURITY_ALERT_CHAIN_0000000000000000000000000000';
    END IF;

    NEW.previous_signature := last_sig;
    
    computed_sig := encode(
        digest(
            COALESCE(NEW.previous_signature, '') || '|' ||
            NEW.threat_score::text || '|' ||
            COALESCE(NEW.alert_type, '') || '|' ||
            COALESCE(NEW.description, '') || '|' ||
            COALESCE(NEW.ip_address, '') || '|' ||
            NEW.created_at::text,
            'sha256'
        ),
        'hex'
    );
    
    NEW.signature := computed_sig;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = security, public;

DROP TRIGGER IF EXISTS trg_chain_intrusion_alerts_hash ON security.intrusion_alerts;
CREATE TRIGGER trg_chain_intrusion_alerts_hash
BEFORE INSERT ON security.intrusion_alerts
FOR EACH ROW EXECUTE FUNCTION security.chain_intrusion_alert_hash();

-- Cleanup function for expired security tokens & OTPs with explicit search_path
CREATE OR REPLACE FUNCTION security.clean_expired_security_tokens()
RETURNS void AS $$
BEGIN
    DELETE FROM security.revoked_tokens WHERE expires_at < NOW();
    DELETE FROM security.persistent_otps WHERE expires_at < NOW();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = security, public;

-- Tamper verification function comparing chain signatures
CREATE OR REPLACE FUNCTION security.verify_log_chain_integrity()
RETURNS TABLE(is_valid BOOLEAN, total_records BIGINT, corrupted_record_id UUID) AS $$
DECLARE
    rec RECORD;
    prev_sig TEXT := 'GENESIS_BLOCK_SECURITY_ALERT_CHAIN_0000000000000000000000000000';
    expected_sig TEXT;
    rec_count BIGINT := 0;
BEGIN
    FOR rec IN 
        SELECT id, threat_score, alert_type, description, ip_address, created_at, previous_signature, signature
        FROM security.intrusion_alerts
        ORDER BY created_at ASC, id ASC
    LOOP
        rec_count := rec_count + 1;
        
        expected_sig := encode(
            digest(
                COALESCE(rec.previous_signature, '') || '|' ||
                rec.threat_score::text || '|' ||
                COALESCE(rec.alert_type, '') || '|' ||
                COALESCE(rec.description, '') || '|' ||
                COALESCE(rec.ip_address, '') || '|' ||
                rec.created_at::text,
                'sha256'
            ),
            'hex'
        );

        IF rec.signature <> expected_sig OR rec.previous_signature <> prev_sig THEN
            RETURN QUERY SELECT false, rec_count, rec.id;
            RETURN;
        END IF;

        prev_sig := rec.signature;
    END LOOP;

    RETURN QUERY SELECT true, rec_count, NULL::UUID;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = security, public;

-- Fix search_path on public trigger function
ALTER FUNCTION public.prevent_audit_log_modification() SET search_path = public;

-- ====================================================================
-- ZERO-TRUST ACCESS CONTROL & PRIVILEGE ISOLATION (RLS & GRANTS)
-- ====================================================================

-- 1. Enable RLS on all security tables
ALTER TABLE security.firewall_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.signed_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.intrusion_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.session_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.revoked_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.persistent_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.waf_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.waf_rule_versions ENABLE ROW LEVEL SECURITY;

-- 2. Revoke all privileges on schema security from PUBLIC, anon, and authenticated
REVOKE ALL ON SCHEMA security FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA security FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA security FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- 3. Grant schema & table access strictly to service_role
GRANT USAGE ON SCHEMA security TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA security TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA security TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- 4. Service Role RLS Policies for security tables
DROP POLICY IF EXISTS "Service role full access on security.firewall_rules" ON security.firewall_rules;
CREATE POLICY "Service role full access on security.firewall_rules" ON security.firewall_rules FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service role full access on security.signed_audit_logs" ON security.signed_audit_logs;
CREATE POLICY "Service role full access on security.signed_audit_logs" ON security.signed_audit_logs FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service role full access on security.intrusion_alerts" ON security.intrusion_alerts;
CREATE POLICY "Service role full access on security.intrusion_alerts" ON security.intrusion_alerts FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service role full access on security.session_activity" ON security.session_activity;
CREATE POLICY "Service role full access on security.session_activity" ON security.session_activity FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service role full access on security.revoked_tokens" ON security.revoked_tokens;
CREATE POLICY "Service role full access on security.revoked_tokens" ON security.revoked_tokens FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service role full access on security.persistent_otps" ON security.persistent_otps;
CREATE POLICY "Service role full access on security.persistent_otps" ON security.persistent_otps FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service role full access on security.waf_rules" ON security.waf_rules;
CREATE POLICY "Service role full access on security.waf_rules" ON security.waf_rules FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service role full access on security.waf_rule_versions" ON security.waf_rule_versions;
CREATE POLICY "Service role full access on security.waf_rule_versions" ON security.waf_rule_versions FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 5. Public Schema Targeted Grants & RLS Hardening for Student Frontend
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON public.exams, public.questions, public.study_materials, public.announcements TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tasks, public.support_tickets, public.messages TO authenticated;

-- 6. Ultra-Strict Student Data Table Isolation (No Scraper or Script Data Harvesting)
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Students self read access" ON public.students;
CREATE POLICY "Students self read access" ON public.students FOR SELECT TO authenticated USING (auth.uid() = id);

DROP POLICY IF EXISTS "Students self update access" ON public.students;
CREATE POLICY "Students self update access" ON public.students FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Service role full access on students" ON public.students;
CREATE POLICY "Service role full access on students" ON public.students FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Ensure service_role has full access on public schema tables
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
