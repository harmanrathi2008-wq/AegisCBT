import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isEnrollmentCurrentlyActive,
  isTerminalOrderStatus,
  canCancelPendingOrder,
  evaluateEnrollMutationGuard,
  filterBatchesForViewer,
  canRequestLateExamAccess
} from '../services/paymentService.js';
import {
  isStudentAccountBlocked,
  GLOBAL_POLICY_ALLOWED_FIELDS,
  STUDENT_POLICY_ALLOWED_FIELDS,
  filterPolicyFields,
  extractAssignBatchId,
  extractAssignExamId
} from '../services/securityHardeningHelpers.js';
import fs from 'node:fs';
import path from 'node:path';

test('1. Suspended or revoked enrollments cannot self-reactivate via join-code or free enrollment', () => {
  const activeBatch = { id: 'b-1', title: 'Physics Batch', status: 'active' };
  const blocked = evaluateEnrollMutationGuard({
    batch: activeBatch,
    existingEnrollment: { id: 'e-1', status: 'suspended' },
    student: { id: 's-1', status: 'active' },
    isAdmin: false
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.code, 'ENROLLMENT_SUSPENDED');
  assert.equal(blocked.status, 403);

  const revokedBlocked = evaluateEnrollMutationGuard({
    batch: activeBatch,
    existingEnrollment: { id: 'e-2', status: 'revoked' },
    student: { id: 's-1', status: 'active' },
    isAdmin: false
  });
  assert.equal(revokedBlocked.allowed, false);
  assert.equal(revokedBlocked.code, 'ENROLLMENT_SUSPENDED');

  // Admin override remains allowed for manual administrative reinstatement
  const adminOverride = evaluateEnrollMutationGuard({
    batch: activeBatch,
    existingEnrollment: { id: 'e-1', status: 'suspended' },
    student: { id: 's-1', status: 'active' },
    isAdmin: true
  });
  assert.equal(adminOverride.allowed, true);
});

test('2. Blocked student accounts and inactive batches are rejected on batch enrollment', () => {
  const activeBatch = { id: 'b-1', status: 'active' };
  const blockedStudent = { id: 's-2', status: 'suspended' };

  assert.equal(isStudentAccountBlocked(blockedStudent), true);
  // Regression check: passing a string does NOT match object shape
  assert.equal(isStudentAccountBlocked('suspended'), false);

  const studentBlocked = evaluateEnrollMutationGuard({
    batch: activeBatch,
    existingEnrollment: null,
    student: blockedStudent,
    isAdmin: false
  });
  assert.equal(studentBlocked.allowed, false);
  assert.equal(studentBlocked.code, 'STUDENT_ACCOUNT_BLOCKED');

  const archivedBlocked = evaluateEnrollMutationGuard({
    batch: { id: 'b-2', status: 'archived' },
    existingEnrollment: null,
    student: { id: 's-1', status: 'active' },
    isAdmin: false
  });
  assert.equal(archivedBlocked.allowed, false);
  assert.equal(archivedBlocked.code, 'BATCH_INACTIVE');
});

test('3. Private batches and archived cohorts are filtered out for non-admin catalog viewers', () => {
  const catalog = [
    { id: '1', title: 'Public Cohort', status: 'active', visibility: 'public' },
    { id: '2', title: 'Invite Cohort', status: 'active', visibility: 'private' },
    { id: '3', title: 'Archived Public', status: 'archived', visibility: 'public' },
    { id: '4', title: 'Legacy Null Visibility', status: 'active' }
  ];

  const studentView = filterBatchesForViewer(catalog, { isAdmin: false });
  assert.deepEqual(
    studentView.map((b) => b.id),
    ['1', '4']
  );

  const adminView = filterBatchesForViewer(catalog, { isAdmin: true });
  assert.equal(adminView.length, 4);
});

test('4. Expired batch enrollments fail active checks cleanly across proctoring & exam gates', () => {
  const nowMs = Date.UTC(2026, 7, 15, 12, 0, 0);

  assert.equal(
    isEnrollmentCurrentlyActive(
      { status: 'active', expires_at: new Date(nowMs - 60_000).toISOString() },
      nowMs
    ),
    false
  );
  assert.equal(
    isEnrollmentCurrentlyActive(
      { status: 'active', expires_at: new Date(nowMs + 60_000).toISOString() },
      nowMs
    ),
    true
  );
  assert.equal(
    isEnrollmentCurrentlyActive(
      { status: 'active', expires_at: null },
      nowMs
    ),
    true
  );
});

test('5. Terminal vs cancellable payment order lifecycle guards protect vouchers and settled ledgers', () => {
  assert.equal(isTerminalOrderStatus('refunded'), true);
  assert.equal(isTerminalOrderStatus('disputed'), true);
  assert.equal(isTerminalOrderStatus('cancelled'), true);
  assert.equal(isTerminalOrderStatus('pending'), false);
  assert.equal(isTerminalOrderStatus('created'), false);

  assert.equal(canCancelPendingOrder('created'), true);
  assert.equal(canCancelPendingOrder('pending'), true);
  assert.equal(canCancelPendingOrder('verified'), false);
  assert.equal(canCancelPendingOrder('refunded'), false);
});

test('6. Unenrolled students cannot request late-entry access to paid-batch or unpublished exams', () => {
  const deniedRestricted = canRequestLateExamAccess({
    exam: { id: 'ex-1', status: 'active' },
    hasDirectOrBatchAccess: false,
    hasRestrictions: true
  });
  assert.equal(deniedRestricted.allowed, false);
  assert.equal(deniedRestricted.status, 403);
  assert.equal(deniedRestricted.code, 'BATCH_OR_ASSIGNMENT_REQUIRED');

  const deniedDraft = canRequestLateExamAccess({
    exam: { id: 'ex-2', status: 'draft' },
    hasDirectOrBatchAccess: false,
    hasRestrictions: false
  });
  assert.equal(deniedDraft.allowed, false);
  assert.equal(deniedDraft.code, 'EXAM_NOT_PUBLISHED');

  const allowedBatchStudent = canRequestLateExamAccess({
    exam: { id: 'ex-1', status: 'active' },
    hasDirectOrBatchAccess: true,
    hasRestrictions: true
  });
  assert.equal(allowedBatchStudent.allowed, true);
});

test('7. Policy allowlist filters strip unexpected keys and preserve proctoring_strictness', () => {
  const globalFiltered = filterPolicyFields(
    {
      ai_daily_limit: 50,
      proctoring_strictness: 'strict',
      __proto__: { polluted: true },
      role: 'super_admin'
    },
    GLOBAL_POLICY_ALLOWED_FIELDS
  );
  assert.deepEqual(globalFiltered, {
    ai_daily_limit: 50,
    proctoring_strictness: 'strict'
  });

  const studentFiltered = filterPolicyFields(
    {
      exams_enabled: true,
      proctoring_strictness: 'lenient',
      advanced_access: true,
      notes: 'Approved accommodation',
      is_banned: false
    },
    STUDENT_POLICY_ALLOWED_FIELDS
  );
  assert.deepEqual(studentFiltered, {
    exams_enabled: true,
    proctoring_strictness: 'lenient',
    advanced_access: true,
    notes: 'Approved accommodation'
  });
});

test('8. Assign-batch/exam helpers accept both camelCase and snake_case, and client telemetry routes through nonce layer', () => {
  assert.equal(extractAssignBatchId({ batchId: 'b-camel' }), 'b-camel');
  assert.equal(extractAssignBatchId({ batch_id: 'b-snake' }), 'b-snake');
  assert.equal(extractAssignBatchId({}), '');

  assert.equal(extractAssignExamId({ exam_id: 'ex-snake' }), 'ex-snake');
  assert.equal(extractAssignExamId({ examId: 'ex-camel' }), 'ex-camel');
  assert.equal(extractAssignExamId(null), '');

  const examUiSrc = fs.readFileSync(path.resolve('src/pages/student/ExamInterface.jsx'), 'utf8');
  assert.match(examUiSrc, /sendSequencedProctoringEvent/);
  assert.doesNotMatch(examUiSrc, /apiClient\(['"]\/api\/proctoring\/log-incident['"]/);

  const apiSrc = fs.readFileSync(path.resolve('src/lib/api.js'), 'utf8');
  assert.match(apiSrc, /sendSequencedProctoringEvent/);
  assert.match(apiSrc, /JSON\.stringify\(\{\s*batchId\s*\}\)/);
});

test('9. No simulated demo routes, SOAR simulation injectors, or demo seed scripts exist in portal', () => {
  assert.equal(fs.existsSync(path.resolve('src/pages/public/LiveDemoSandbox.jsx')), false);
  assert.equal(fs.existsSync(path.resolve('src/components/admin/SOARSimulationPanel.jsx')), false);
  assert.equal(fs.existsSync(path.resolve('supabase/seed_demo.sql')), false);

  const filesToCheck = [
    'src/App.jsx',
    'src/pages/LandingPage/components/HeroSection.jsx',
    'src/pages/LandingPage/components/Navbar.jsx',
    'src/pages/public/SecurityProtocol.jsx',
    'src/pages/admin/SecurityCommandCenter.jsx',
    'middleware/rateLimiters.js',
    'scripts/setup-db.js'
  ];

  for (const relPath of filesToCheck) {
    const content = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.doesNotMatch(content, /LiveDemoSandbox|SOARSimulationPanel|seed_demo|\/demo['"`]|127\.0\.0\.1 \(Simulated\)/);
  }
});

