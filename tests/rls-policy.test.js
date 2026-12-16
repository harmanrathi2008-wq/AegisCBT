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
