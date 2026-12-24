-- ============================================================================
-- DIAGNOSTIC: PostgreSQL / Supabase Security, RLS & Schema Verification
-- Run this against Postgres/Supabase to verify schema parity, RLS enforcement,
-- role privileges, SECURITY DEFINER RPC permissions, and immutability triggers.
-- ============================================================================

-- 1. List all public base tables and views
SELECT table_name, table_type
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_type, table_name;

-- 2. Verify Row-Level Security (RLS) enablement across all public tables
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls,
  COALESCE(p.policy_count, 0) AS policy_count
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN (
  SELECT tablename, COUNT(*) AS policy_count
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public'
  GROUP BY tablename
) p ON p.tablename = c.relname
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relrowsecurity ASC, c.relname ASC;

-- 3. Flag any non-service_role permissive USING (true) / WITH CHECK (true) policies
SELECT tablename, policyname, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND NOT ('service_role' = ANY(roles) AND array_length(roles, 1) = 1)
  AND (
    lower(regexp_replace(COALESCE(qual, ''), '[\s()]+', '', 'g')) = 'true'
    OR lower(regexp_replace(COALESCE(with_check, ''), '[\s()]+', '', 'g')) = 'true'
  )
ORDER BY tablename, policyname;

-- 4. Inspect direct table/view grants held by PUBLIC, anon, or authenticated
SELECT table_name, grantee, privilege_type, is_grantable
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated')
ORDER BY table_name, grantee, privilege_type;

-- 5. Check SECURITY DEFINER RPC search_path pinning and execution privileges
SELECT
  p.oid::regprocedure::text AS function_signature,
  p.prosecdef AS security_definer,
  p.proconfig AS function_config,
  EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
    WHERE acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ) AS public_exec,
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
    THEN has_function_privilege('anon', p.oid, 'EXECUTE') ELSE NULL END AS anon_exec,
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
    THEN has_function_privilege('authenticated', p.oid, 'EXECUTE') ELSE NULL END AS authenticated_exec,
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
    THEN has_function_privilege('service_role', p.oid, 'EXECUTE') ELSE NULL END AS service_role_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'security')
  AND p.prokind = 'f'
  AND p.prosecdef = true
ORDER BY function_signature;

-- 6. Verify foreign keys using PostgreSQL native catalogs
SELECT
  con.conname AS constraint_name,
  src.relname AS table_name,
  src_att.attname AS column_name,
  tgt.relname AS referenced_table_name,
  tgt_att.attname AS referenced_column_name
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class src ON src.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = src.relnamespace
JOIN pg_catalog.pg_class tgt ON tgt.oid = con.confrelid
JOIN LATERAL unnest(con.conkey, con.confkey) AS cols(src_attnum, tgt_attnum) ON true
JOIN pg_catalog.pg_attribute src_att ON src_att.attrelid = src.oid AND src_att.attnum = cols.src_attnum
JOIN pg_catalog.pg_attribute tgt_att ON tgt_att.attrelid = tgt.oid AND tgt_att.attnum = cols.tgt_attnum
WHERE n.nspname = 'public'
  AND con.contype = 'f'
ORDER BY src.relname, con.conname;

-- 7. Verify critical immutability & cleanup triggers exist and are enabled
SELECT
  cls.relname AS table_name,
  trg.tgname AS trigger_name,
  trg.tgenabled AS enabled_mode
FROM pg_catalog.pg_trigger trg
JOIN pg_catalog.pg_class cls ON cls.oid = trg.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = cls.relnamespace
WHERE n.nspname = 'public'
  AND NOT trg.tgisinternal
ORDER BY cls.relname, trg.tgname;

-- 8. Check key table presence across migrations 03..53
SELECT
  req.table_name,
  to_regclass('public.' || req.table_name) IS NOT NULL AS exists_in_public
FROM (VALUES
  ('students'), ('admins'), ('exams'), ('questions'), ('exam_results'),
  ('exam_sessions'), ('proctoring_sessions'), ('proctoring_events'),
  ('proctoring_evidence'), ('proctor_snapshots'), ('proctor_locks'),
  ('signed_audit_logs'), ('signed_audit_checkpoints'), ('revoked_tokens'),
  ('persistent_otps'), ('batch_vouchers'), ('batch_voucher_redemptions'),
  ('batch_payment_orders'), ('payment_ledger_events'), ('payment_webhook_deliveries'),
  ('outbound_webhook_endpoints'), ('exam_outage_events'), ('active_visitor_sessions')
) AS req(table_name)
ORDER BY req.table_name;
