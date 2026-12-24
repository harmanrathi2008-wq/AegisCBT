import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateExamQuestions,
  extractRequestAuthToken,
  hasCsrfExemptBearerToken
} from '../services/securityHardeningHelpers.js';
import { computeReviewScoreFromEvents } from '../backend/app/routes/proctoringRoutes.js';

const ROOT = process.cwd();
const readSource = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('1. extractRequestAuthToken & hasCsrfExemptBearerToken enforce Bearer-over-cookie precedence and reject dummy Bearer CSRF waivers', () => {
  // Explicit Authorization: Bearer takes strict precedence over cookies with NO cookie fallback
  const bearerAndCookieReq = {
    headers: { authorization: 'Bearer forged_or_fresh_token' },
    cookies: { hrta_session_token: 'cookie_victim_session_token_123456' }
  };
  const extracted = extractRequestAuthToken(bearerAndCookieReq);
  assert.equal(extracted.token, 'forged_or_fresh_token');
  assert.equal(extracted.source, 'bearer');
  assert.equal(extracted.explicitBearer, true);

  // Dummy Bearer token MUST NOT waive CSRF when auth cookies are present
  assert.equal(hasCsrfExemptBearerToken({
    headers: { authorization: 'Bearer x' },
    cookies: { hrta_session_token: 'cookie_victim_session' }
  }), false);

  assert.equal(hasCsrfExemptBearerToken({
    headers: { authorization: 'Bearer dummy_unstructured_string_over_24_chars' },
    cookies: { hrta_session_token: 'cookie_victim_session' }
  }), false);

  // Valid JWT or hex CSPRNG Bearer token is accepted
  assert.equal(hasCsrfExemptBearerToken({
    headers: { authorization: 'Bearer eeeeee.pppppp.ssssss' },
    cookies: { hrta_session_token: 'cookie_victim_session' }
  }), false); // Wait: structured JWT must still be >= 24 chars
  assert.equal(hasCsrfExemptBearerToken({
    headers: { authorization: 'Bearer eeeeeeeeeeee.pppppppppppp.ssssssssssss' },
    cookies: { hrta_session_token: 'cookie_victim_session' }
  }), true);
  assert.equal(hasCsrfExemptBearerToken({
    headers: { authorization: `Bearer ${'a'.repeat(64)}` },
    cookies: { hrta_session_token: 'cookie_victim_session' }
  }), true);

  // When no Bearer header exists, falls back cleanly to cookie then x-exam-session-token on exam routes
  const cookieOnly = extractRequestAuthToken({
    headers: { 'x-exam-session-token': 'exam_tok' },
    cookies: { sessionToken: 'student_cookie_tok' }
  }, { isExamAuthorizedRoute: true });
  assert.equal(cookieOnly.token, 'student_cookie_tok');
  assert.equal(cookieOnly.source, 'cookie');
});

test('2. evaluateExamQuestions enforces shared grading parity across submit-exam and review endpoints', () => {
  const exam = { total_marks: 20 }; // No exam.negative_marks -> defaults to 0
  const questions = [
    { id: 'q1', type: 'mcq_single', correct_answer: 'B', positive_marks: 4 },
    { id: 'q2', type: 'numerical_decimal', correct_answer: '3.14', positive_marks: 4 },
    { id: 'q3', type: 'numerical_integer', correct_answer: '10 to 12', positive_marks: 4 },
    { id: 'q4', type: 'mcq_multiple', correct_answer: ['A', 'C'], positive_marks: 4 },
    { id: 'q5', type: 'subjective', correct_answer: 'Essay rubric', positive_marks: 4, negative_marks: 2 },
    { id: 'q6', type: 'mcq_single', correct_answer: 'A', positive_marks: 4, status: 'dropped' }
  ];

  const evalResult = evaluateExamQuestions({
    questions,
    exam,
    answers: {
      q1: 'D', // wrong -> 0 negative since exam has no negative_marks
      q2: '3.149', // within < 0.0101 tolerance -> +4
      q3: '11', // inside "10 to 12" range -> +4
      q4: ['A', 'A'], // duplicate selected option -> only 1 distinct correct -> +2 partial
      q5: 'My detailed derivation', // manual graded, pending -> 0 (not penalized -2!)
      q6: 'C' // dropped -> 0
    },
    subjectiveScores: { q5: 3 },
    questionStatuses: { q2: 42 }
  });

  // 0 + 4 + 4 + 2 + 3 + 0 = 13
  assert.equal(evalResult.totalScore, 13);
  assert.equal(evalResult.clampedScore, 13);
  assert.equal(evalResult.evaluatedQuestions[0].marks_awarded, 0);
  assert.equal(evalResult.evaluatedQuestions[1].marks_awarded, 4);
  assert.equal(evalResult.evaluatedQuestions[1].time_spent_seconds, 42);
  assert.equal(evalResult.evaluatedQuestions[2].marks_awarded, 4);
  assert.equal(evalResult.evaluatedQuestions[3].marks_awarded, 2);
  assert.equal(evalResult.evaluatedQuestions[3].is_partial, true);
  assert.equal(evalResult.evaluatedQuestions[4].marks_awarded, 3);
  assert.equal(evalResult.evaluatedQuestions[5].is_dropped, true);
  assert.equal(evalResult.evaluatedQuestions[5].marks_awarded, 0);
});

test('3. computeReviewScoreFromEvents excludes APPROVED, DISMISSED, and CLEARED_FALSE_POSITIVE events', () => {
  const score = computeReviewScoreFromEvents([
    { event_type: 'NO_FACE', severity: 'critical', review_status: 'approved' },
    { event_type: 'MULTIPLE_FACES', severity: 'high', review_status: 'DISMISSED' },
    { event_type: 'TAB_SWITCH', severity: 'critical', metadata: { review_status: 'CLEARED_FALSE_POSITIVE' } },
    { event_type: 'AUDIO_SPIKE', severity: 'high', review_status: 'rejected' }
  ]);
  assert.equal(score, 8);
});

test('4. Server security, student PII/lifecycle, scorecard & batch fixes are wired in source modules', () => {
  const serverSrc = readSource('server.js');
  const paymentRoutesSrc = readSource('backend/app/routes/paymentRoutes.js');
  const batchRoutesSrc = readSource('backend/app/routes/batchRoutes.js');
  const aiRoutesSrc = readSource('backend/app/routes/aiRoutes.js');
  const authTokenSrc = readSource('src/lib/authToken.js');
  const examLoginSrc = readSource('src/pages/student/ExamLogin.jsx');
  const examInterfaceSrc = readSource('src/pages/student/ExamInterface.jsx');
  const scorecardViewSrc = readSource('src/pages/public/ScorecardVerificationView.jsx');

  // Auth / CSRF / Session Hijack
  assert.ok(serverSrc.includes('extractRequestAuthToken(req'));
  assert.ok(serverSrc.includes('hasCsrfExemptBearerToken(req)'));
  assert.ok(!serverSrc.includes("cachedSession.role !== 'student'"));

  // Unified grading & scoped face upload & authoritative questions attempt
  assert.ok(serverSrc.includes("evaluateExamQuestions({"));
  assert.ok(serverSrc.includes(".update({ face_snapshot_url: snapshotUrl })") && serverSrc.includes(".eq('status', 'in_progress')"));
  assert.ok(serverSrc.includes('authoritativeAttemptNumber'));

  // Student PII, Auth fail-closed, ISO DOB on PUT, DELETE revocation
  assert.ok(!serverSrc.includes(".ilike('email', userEmail)"));
  assert.ok(serverSrc.includes('provisionOrLinkStudentAuthUser'));
  assert.ok(serverSrc.includes('findStudentsByEmailBounded'));
  assert.ok(serverSrc.includes('invalidateStudentEmailBlindIndex'));
  assert.ok(serverSrc.includes('dobParsed.iso'));
  assert.ok(serverSrc.includes(".update({ is_revoked: true })"));

  // Scorecard notification & atomic single-use consumption
  assert.ok(serverSrc.includes("templateType: 'RESULT_AVAILABLE'"));
  assert.ok(!serverSrc.includes("Boolean(enqueueRes?.success)"));
  assert.ok(serverSrc.includes("if (consumeErr || !consumedToken)"));

  // Payment reconcile fail-closed, batch code ILIKE, AI encrypted email lookup
  assert.ok(paymentRoutesSrc.includes('if (!finalized?.ok)'));
  assert.ok(batchRoutesSrc.includes(".ilike('join_code', stripSqlLikeWildcards(codeCheck.code))"));
  assert.ok(aiRoutesSrc.includes('findStudentByEncryptedEmail'));

  // Frontend exam & scorecard protections
  assert.ok(authTokenSrc.includes("window.location.pathname.startsWith('/student/exam')"));
  assert.ok(examLoginSrc.includes('requiresFaceStep'));
  assert.ok(!examInterfaceSrc.includes('local_draft_'));
  assert.ok(!examInterfaceSrc.includes("cachedProctoring !== 'false'"));
  assert.ok(examInterfaceSrc.includes('err.nonRetryable'));
  assert.ok(examInterfaceSrc.includes('let wasFullscreen = detectFullscreenState();'));
  assert.ok(examInterfaceSrc.includes('if (wasFullscreen && !isFs && !isSubmittedRef.current)'));
  assert.ok(scorecardViewSrc.includes('fetchSingleUseVerification'));
});
