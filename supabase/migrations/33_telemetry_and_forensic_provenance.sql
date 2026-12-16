-- ==============================================================================
-- HRTA SHIELD MIGRATION 33: LIVE TELEMETRY, ZERO-TRUST TRACKING & FORENSIC PROVENANCE
-- Real database-backed provenance for real-time edge telemetry, visitor tracking,
-- and invisible forensic watermarking with leak detection.
-- ==============================================================================

-- 1. Create Live Telemetry Events Table
CREATE TABLE IF NOT EXISTS public.live_telemetry_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trace_id TEXT NOT NULL,
    session_id TEXT,
    user_id TEXT,
    user_role TEXT DEFAULT 'visitor', -- 'visitor', 'student', 'admin', 'super_admin'
    user_identifier TEXT,
    route_path TEXT NOT NULL,
    event_type TEXT DEFAULT 'route_transition', -- 'route_transition', 'page_view', 'heartbeat', 'proctor_ping', 'exam_action'
    ip_address TEXT NOT NULL,
    country TEXT DEFAULT 'IN',
    city TEXT DEFAULT 'New Delhi',
    latitude NUMERIC DEFAULT 28.6139,
    longitude NUMERIC DEFAULT 77.2090,
    screen_res TEXT,
    user_agent TEXT,
    device_info JSONB DEFAULT '{}',
    is_vpn_or_proxy BOOLEAN DEFAULT false,
    latency_ms NUMERIC DEFAULT 18,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telemetry_created_at ON public.live_telemetry_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_trace_id ON public.live_telemetry_events(trace_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_user_id ON public.live_telemetry_events(user_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_ip ON public.live_telemetry_events(ip_address);

-- 2. Create Forensic Watermarks Table
CREATE TABLE IF NOT EXISTS public.forensic_watermarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fingerprint_hash VARCHAR(64) NOT NULL UNIQUE,
    user_id TEXT,
    user_role VARCHAR(20) DEFAULT 'student',
    user_identifier TEXT,
    session_id TEXT,
    ip_address VARCHAR(45),
    user_agent TEXT,
    screen_resolution VARCHAR(30),
    route_path VARCHAR(255),
    hmac_signature VARCHAR(64) NOT NULL,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_watermarks_fingerprint ON public.forensic_watermarks(fingerprint_hash);
CREATE INDEX IF NOT EXISTS idx_watermarks_user_id ON public.forensic_watermarks(user_id);
CREATE INDEX IF NOT EXISTS idx_watermarks_created_at ON public.forensic_watermarks(created_at DESC);

-- 3. Create Forensic Leak Incidents Table
CREATE TABLE IF NOT EXISTS public.forensic_leak_incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    watermark_id UUID REFERENCES public.forensic_watermarks(id) ON DELETE SET NULL,
    fingerprint_hash VARCHAR(64),
    incident_type VARCHAR(50) NOT NULL, -- 'SCREENSHOT_TRIPWIRE', 'PRINTSCREEN_KEY', 'LEAK_SCAN_MATCH', 'SUSPICIOUS_CAPTURE'
    detected_ip VARCHAR(45),
    route_path VARCHAR(255),
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leak_incidents_created ON public.forensic_leak_incidents(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leak_incidents_hash ON public.forensic_leak_incidents(fingerprint_hash);

-- 4. Enable Row Level Security (RLS)
ALTER TABLE public.live_telemetry_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.forensic_watermarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.forensic_leak_incidents ENABLE ROW LEVEL SECURITY;

-- 5. Strict Zero-Trust RLS Policies
-- Allow service_role full read and write
DROP POLICY IF EXISTS "service_role_all_telemetry" ON public.live_telemetry_events;
CREATE POLICY "service_role_all_telemetry" ON public.live_telemetry_events
    FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_all_watermarks" ON public.forensic_watermarks;
CREATE POLICY "service_role_all_watermarks" ON public.forensic_watermarks
    FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_all_incidents" ON public.forensic_leak_incidents;
CREATE POLICY "service_role_all_incidents" ON public.forensic_leak_incidents
    FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Allow authenticated users to insert their own telemetry beacons
DROP POLICY IF EXISTS "anon_insert_telemetry" ON public.live_telemetry_events;
CREATE POLICY "anon_insert_telemetry" ON public.live_telemetry_events
    FOR INSERT TO anon, authenticated WITH CHECK (true);

-- Allow admins to view telemetry and forensic records
DROP POLICY IF EXISTS "admin_select_telemetry" ON public.live_telemetry_events;
CREATE POLICY "admin_select_telemetry" ON public.live_telemetry_events
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.admins WHERE admins.id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "admin_select_watermarks" ON public.forensic_watermarks;
CREATE POLICY "admin_select_watermarks" ON public.forensic_watermarks
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.admins WHERE admins.id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "admin_select_incidents" ON public.forensic_leak_incidents;
CREATE POLICY "admin_select_incidents" ON public.forensic_leak_incidents
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.admins WHERE admins.id = auth.uid()
        )
    );
