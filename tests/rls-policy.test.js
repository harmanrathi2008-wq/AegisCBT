/**
 * Automated RLS Policy & Database Privilege Audit Test Suite
 * ==========================================================
 * 1. Deterministic Static Migration Audit (runs everywhere, zero external DB needed):
 *    Verifies RLS enablement, anon lockdown on answer keys (`questions`), removal of
 *    broad `USING (true)` policies, and Migration 39 unconditional append-only immutability
 *    on `signed_audit_logs`.
 * 2. Live Multi-Role Supabase RLS Integration Tests (runs automatically when
 *    SUPABASE_URL + SUPABASE_ANON_KEY + SUPABASE_SERVICE_ROLE_KEY are provided):
 *    Tests real `anon`, `authenticated` candidate, and `service_role` queries to catch
 *    silent RLS misconfigurations.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

const MIGRATIONS_DIR = path.resolve('supabase/migrations');

function readAllMigrationsSql() {
  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  return files.map((file) => ({
    file,
    sql: fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
  }));
}

test('RLS static audit: all sensitive core tables enable Row Level Security', () => {
  const allSql = readAllMigrationsSql().map((m) => m.sql).join('\n');
  const requiredRlsTables = [
    'students',
    'admins',
    'exams',
    'questions',
    'exam_results',
    'proctoring_events',
    'signed_audit_logs',
    'study_materials'
  ];

  for (const table of requiredRlsTables) {
    const pattern = new RegExp(`ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:public\\.)?${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i');
    assert.ok(pattern.test(allSql), `Expected ENABLE ROW LEVEL SECURITY for table "${table}"`);
  }
});

test('RLS static audit: anon direct access to exam questions (answer keys) is explicitly revoked', () => {
  const mig27 = fs.readFileSync(path.join(MIGRATIONS_DIR, '27_revoke_question_base_access.sql'), 'utf8');
  const mig38 = fs.readFileSync(path.join(MIGRATIONS_DIR, '38_revoke_anon_exam_question_access.sql'), 'utf8');
  const combined = `${mig27}\n${mig38}`;
  assert.match(combined, /REVOKE[\s\S]*ON[\s\S]*questions[\s\S]*FROM[\s\S]*anon/i);
});

test('RLS static audit: Migration 37 removes broad USING(true) policies on study_materials and task_shares', () => {
  const mig37 = fs.readFileSync(path.join(MIGRATIONS_DIR, '37_hardened_zero_trust_rls.sql'), 'utf8');
  assert.match(mig37, /DROP\s+POLICY\s+IF\s+EXISTS\s+"Public read access for study materials"/i);
  assert.match(mig37, /DROP\s+POLICY\s+IF\s+EXISTS\s+"Allow all authenticated read task_shares"/i);
  assert.match(mig37, /student_batch_enrollments/i);
});

test('RLS static audit: Migration 39 makes signed_audit_logs unconditionally append-only and revokes rewrite RPCs', () => {
  const mig39 = fs.readFileSync(path.join(MIGRATIONS_DIR, '39_append_only_audit_log_immutability.sql'), 'utf8');
  assert.match(mig39, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.truncate_and_reset_signed_audit_logs\(\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated,\s*service_role/i);
  assert.match(mig39, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.batch_update_signed_audit_logs\(jsonb\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated,\s*service_role/i);
  assert.match(mig39, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+public\.signed_audit_logs/i);
  assert.match(mig39, /BEFORE\s+TRUNCATE\s+ON\s+public\.signed_audit_logs/i);
  // Ensure the old session-variable bypass is NOT present in Migration 39 trigger function
  assert.doesNotMatch(mig39, /current_setting\s*\(\s*'hrta\.allow_audit_maintenance'/i);
});

test('RLS static audit: Migration 47 locks down active_visitor_sessions from anon and non-admin readers', () => {
  const mig47 = fs.readFileSync(path.join(MIGRATIONS_DIR, '47_rls_telemetry_lockdown_and_scale_indexes.sql'), 'utf8');
  assert.match(mig47, /DROP\s+POLICY\s+IF\s+EXISTS\s+"anon_read_active_sessions"\s+ON\s+public\.active_visitor_sessions/i);
  assert.match(mig47, /CREATE\s+POLICY\s+"admin_read_all_active_sessions"\s+ON\s+public\.active_visitor_sessions/i);
  assert.match(mig47, /SELECT\s+1\s+FROM\s+public\.admins\s+WHERE\s+admins\.id\s*=\s*auth\.uid\(\)/i);
});

test('RLS static audit: Migration 49 hardens un-RLS tables, drops permissive USING(true) policies, fixes admins helper, and pins search_path', () => {
  const mig49 = fs.readFileSync(path.join(MIGRATIONS_DIR, '49_comprehensive_rls_security_hardening.sql'), 'utf8');
  assert.match(mig49, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+email_blind_hash\s+TEXT/i);
  assert.match(mig49, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_students_email_blind_hash/i);
  assert.match(mig49, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.hrta_is_admin\(\)/i);
  assert.match(mig49, /SET\s+search_path\s*=\s*public,\s*pg_temp/i);
  assert.match(mig49, /admins\.user_id/i);
  assert.match(mig49, /prosecdef\s*=\s*true/i);

  for (const tbl of [
    'plans',
    'exam_sections',
    'question_options',
    'feature_flags',
    'proctoring_policies',
    'proctoring_incidents',
    'proctoring_reviews',
    'proctoring_model_versions',
    'batch_doubts',
    'batch_certificates',
    'shield_security_events',
    'proctor_snapshots',
    'live_telemetry_events',
    'student_ai_quotas',
    'batch_policies',
    'student_policy_overrides'
  ]) {
    assert.ok(mig49.includes(`'${tbl}'`), `Expected Migration 49 to explicitly harden table "${tbl}"`);
  }
});

test('RLS static audit: Migration 50 adds 100k concurrent scale composite indexes', () => {
  const mig50 = fs.readFileSync(path.join(MIGRATIONS_DIR, '50_scale_100k_indexes.sql'), 'utf8');
  assert.match(mig50, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_sbe_student_status_batch/i);
  assert.match(mig50, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_exam_results_exam_status_started/i);
  assert.match(mig50, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_exam_results_status_started/i);
  assert.match(mig50, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_exam_results_exam_status_score/i);
  assert.match(mig50, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_proctoring_events_student_exam_occ/i);
});

// Live Multi-Role RLS Integration Suite (runs automatically when Supabase credentials are configured)
const hasLiveSupabase = Boolean(
  process.env.SUPABASE_URL &&
  process.env.SUPABASE_ANON_KEY &&
  process.env.SUPABASE_SERVICE_ROLE_KEY &&
  process.env.RUN_LIVE_RLS_TESTS === 'true'
);

test('RLS live role isolation: anon cannot read questions, students, or signed_audit_logs', { skip: !hasLiveSupabase }, async () => {
  const anonClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

  for (const table of ['questions', 'students', 'exam_results', 'signed_audit_logs', 'proctoring_events']) {
    const { data, error } = await anonClient.from(table).select('*').limit(1);
    const blockedOrEmpty = Boolean(error) || !data || data.length === 0;
    assert.equal(blockedOrEmpty, true, `Anon role must not read rows from ${table}`);
  }
});

test('RLS live role isolation: service_role cannot UPDATE or DELETE signed_audit_logs', { skip: !hasLiveSupabase }, async () => {
  const serviceClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data: rows } = await serviceClient.from('signed_audit_logs').select('id').limit(1);
  if (rows && rows.length > 0) {
    const { error: updateErr } = await serviceClient
      .from('signed_audit_logs')
      .update({ description: 'tamper-test' })
      .eq('id', rows[0].id);
    assert.ok(updateErr, 'UPDATE on signed_audit_logs must be rejected by immutability trigger/privileges');

    const { error: deleteErr } = await serviceClient
      .from('signed_audit_logs')
      .delete()
      .eq('id', rows[0].id);
    assert.ok(deleteErr, 'DELETE on signed_audit_logs must be rejected by immutability trigger/privileges');
  }
});

const hasCandidateLiveCreds = Boolean(
  hasLiveSupabase &&
  process.env.TEST_CANDIDATE_EMAIL &&
  process.env.TEST_CANDIDATE_PASSWORD
);

test('RLS live role isolation: authenticated candidate cannot read admin tables, audit logs, or visitor sessions', { skip: !hasCandidateLiveCreds }, async () => {
  const candidateClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
  const { data: authData, error: signInErr } = await candidateClient.auth.signInWithPassword({
    email: process.env.TEST_CANDIDATE_EMAIL,
    password: process.env.TEST_CANDIDATE_PASSWORD
  });
  assert.equal(signInErr, null, 'Candidate test user sign-in must succeed');
  assert.ok(authData?.session?.access_token, 'Candidate JWT session required');

  for (const restrictedTable of ['admins', 'signed_audit_logs', 'signed_audit_checkpoints', 'active_visitor_sessions', 'outbound_webhook_endpoints']) {
    const { data, error } = await candidateClient.from(restrictedTable).select('*').limit(1);
    const blockedOrEmpty = Boolean(error) || !data || data.length === 0;
    assert.equal(blockedOrEmpty, true, `Authenticated candidate must not read ${restrictedTable}`);
  }
});

const hasStaffLiveCreds = Boolean(
  hasLiveSupabase &&
  process.env.TEST_STAFF_EMAIL &&
  process.env.TEST_STAFF_PASSWORD
);

test('RLS live role isolation: authenticated staff/admin can read active_visitor_sessions but cannot mutate signed_audit_logs', { skip: !hasStaffLiveCreds }, async () => {
  const staffClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
  const { error: signInErr } = await staffClient.auth.signInWithPassword({
    email: process.env.TEST_STAFF_EMAIL,
    password: process.env.TEST_STAFF_PASSWORD
  });
  assert.equal(signInErr, null, 'Staff test user sign-in must succeed');

  const { error: readErr } = await staffClient.from('active_visitor_sessions').select('session_id').limit(1);
  assert.equal(readErr, null, 'Authenticated admin/staff should be able to read active_visitor_sessions');

  const { error: writeAuditErr } = await staffClient
    .from('signed_audit_logs')
    .insert({ event_type: 'RLS_TEST', description: 'Should fail for non-service role' });
  assert.ok(writeAuditErr, 'Staff user must not directly write signed_audit_logs via PostgREST');
});

test('RLS static audit (AUDIT-L6-003): Migration 56 restores append-only signed_audit_checkpoints, revokes clean_expired_persistent_otps, and post-27 prefixes are unique', () => {
  const mig56 = fs.readFileSync(path.join(MIGRATIONS_DIR, '56_audit_checkpoints_and_otp_cleanup_lockdown.sql'), 'utf8');
  assert.match(mig56, /FOR\s+INSERT\s+TO\s+service_role/i);
  assert.match(mig56, /FOR\s+SELECT\s+TO\s+service_role/i);
  assert.match(mig56, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE\s+public\.signed_audit_checkpoints/i);
  assert.match(mig56, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.clean_expired_persistent_otps\(\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i);

  const post27Prefixes = fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => f.match(/^(\d+)_/)?.[1])
    .filter((p) => p && Number(p) >= 28);
  assert.equal(new Set(post27Prefixes).size, post27Prefixes.length, 'Post-27 migrations must use strictly unique numeric prefixes');
});
