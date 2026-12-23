-- Migration 04: Security Hardening Tables (JWT Revocation & Distributed OTPs)

-- 1. Create Revoked Tokens table for instant JWT session invalidation
CREATE TABLE IF NOT EXISTS public.revoked_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_id TEXT NOT NULL UNIQUE,
    user_id TEXT,
    revoked_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

-- Index for fast token revocation checks
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_token_id ON public.revoked_tokens(token_id);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires_at ON public.revoked_tokens(expires_at);

-- Enable RLS on revoked_tokens
ALTER TABLE public.revoked_tokens ENABLE ROW LEVEL SECURITY;

-- Allow service role full access to revoked_tokens
DROP POLICY IF EXISTS "Service role full access on revoked_tokens" ON public.revoked_tokens;
CREATE POLICY "Service role full access on revoked_tokens" 
ON public.revoked_tokens 
FOR ALL 
USING (auth.role() = 'service_role');


-- 2. Create Persistent OTPs table for distributed multi-instance OTP verification
CREATE TABLE IF NOT EXISTS public.persistent_otps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INT DEFAULT 0
);

-- Index for fast lookup by email and expiry
CREATE INDEX IF NOT EXISTS idx_persistent_otps_email ON public.persistent_otps(email);
CREATE INDEX IF NOT EXISTS idx_persistent_otps_expires ON public.persistent_otps(expires_at);

-- Enable RLS on persistent_otps
ALTER TABLE public.persistent_otps ENABLE ROW LEVEL SECURITY;

-- Service role policy for persistent_otps
DROP POLICY IF EXISTS "Service role full access on persistent_otps" ON public.persistent_otps;
CREATE POLICY "Service role full access on persistent_otps" 
ON public.persistent_otps 
FOR ALL 
USING (auth.role() = 'service_role');


-- 3. Automated Cleanup Function for Expired Security Tokens & OTPs
CREATE OR REPLACE FUNCTION public.clean_expired_security_tokens()
RETURNS void AS $$
BEGIN
    DELETE FROM public.revoked_tokens WHERE expires_at < NOW();
    DELETE FROM public.persistent_otps WHERE expires_at < NOW();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
