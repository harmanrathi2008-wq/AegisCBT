import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAccuracyPercentage,
  computeAccuracyAcrossResults,
  computeCompetitionLeaderboard,
  computeCohortStandings,
  computeBatchStudentRank,
  computeConsecutiveDayStreak,
  computeWeeklyPerformanceCurve
} from '../services/academicAnalyticsService.js';
import { evaluateExamQuestions } from '../services/securityHardeningHelpers.js';
import { computeAudioAcousticMetrics } from '../src/proctoring/engine/proctoringEngine.js';

test('True objective accuracy returns null on 0 attempted and never falls back to score % or drafts', () => {
  assert.equal(computeAccuracyPercentage(0, 0), null);
  assert.equal(computeAccuracyPercentage(9, 3), 75);
  assert.equal(computeAccuracyPercentage(7, 2), 77.8);

  const mixedResults = [
    { status: 'in_progress', correct_count: 10, wrong_count: 0, percentage: 0 },
    { status: 'published', correct_count: 6, wrong_count: 2 },
    { status: 'submitted', correct_count: 2, wrong_count: 2 }
  ];
  assert.equal(computeAccuracyAcrossResults(mixedResults), 66.7);
  assert.equal(computeAccuracyAcrossResults([{ status: 'in_progress', correct_count: 5, wrong_count: 0 }]), null);
});

test('Competition leaderboard breaks ties cleanly and assigns 1, 1, 3 ranks & NTA percentiles', () => {
  const results = [
    { id: 'r1', student_id: 's1', percentage: 80, total_score: 240, started_at: '2026-12-01T09:00:00Z', submitted_at: '2026-12-01T11:30:00Z', status: 'published' },
    { id: 'r2', student_id: 's2', percentage: 90, total_score: 270, started_at: '2026-12-01T09:00:00Z', submitted_at: '2026-12-01T11:45:00Z', status: 'published' },
    { id: 'r3', student_id: 's3', percentage: 90, total_score: 270, started_at: '2026-12-01T09:00:00Z', submitted_at: '2026-12-01T10:50:00Z', status: 'published' },
    { id: 'r4', student_id: 's4', percentage: 60, total_score: 180, started_at: '2026-12-01T09:00:00Z', submitted_at: '2026-12-01T10:00:00Z', status: 'published' }
  ];

  const ranked = computeCompetitionLeaderboard(results);
  // Faster tie-breaker s3 comes before s2, both share Rank #1; r1 gets Rank #3; r4 gets Rank #4
  assert.deepEqual(ranked.map((r) => ({ id: r.id, rank: r.rank, percentile: r.percentile })), [
    { id: 'r3', rank: 1, percentile: 100 },
    { id: 'r2', rank: 1, percentile: 100 },
    { id: 'r1', rank: 3, percentile: 50 },
    { id: 'r4', rank: 4, percentile: 25 }
  ]);

  const standings = computeCohortStandings(results);
  assert.equal(standings.get('r1').rank, 3);
  assert.equal(standings.get('r1').percentile, 50);
});

test('Batch student rank returns null when student has 0 completed exams and uses best attempt per exam', () => {
  const cohort = [
    { student_id: 'sA', exam_id: 'e1', percentage: 92, total_score: 92, status: 'submitted', created_at: '2026-12-10T10:00:00Z' },
    { student_id: 'sB', exam_id: 'e1', percentage: 60, total_score: 60, status: 'submitted', created_at: '2026-12-10T10:00:00Z' },
    { student_id: 'sB', exam_id: 'e1', percentage: 92, total_score: 92, status: 'published', created_at: '2026-12-11T10:00:00Z' },
    { student_id: 'sC', exam_id: 'e1', percentage: 40, total_score: 40, status: 'in_progress', created_at: '2026-12-11T10:00:00Z' }
  ];

  // sC only has an in_progress draft -> unranked (null)
  assert.equal(computeBatchStudentRank(cohort, 'sC').rank, null);
  assert.equal(computeBatchStudentRank(cohort, 'sUnknown').rank, null);
  // sA and sB tie at 92% -> both rank 1 across 2 rated students
  const rankB = computeBatchStudentRank(cohort, 'sB');
  assert.equal(rankB.rank, 1);
  assert.equal(rankB.ratedStudentsCount, 2);
});

test('Consecutive daily study streak requires unbroken completed submissions up to today/yesterday without 30-day cap or fake 1d', () => {
  const nowMs = Date.parse('2026-12-16T10:00:00Z');

  // Empty or in_progress only -> 0
  assert.equal(computeConsecutiveDayStreak([{ status: 'in_progress', created_at: '2026-12-16T08:00:00Z' }], nowMs), 0);

  // Stale submission 5 days ago -> 0 (no forced fake 1d streak)
  assert.equal(computeConsecutiveDayStreak([{ status: 'submitted', submitted_at: '2026-12-11T08:00:00Z' }], nowMs), 0);

  // Unbroken 35-day streak ending yesterday -> 35 (verifies no 30-day cap & yesterday grace)
  const longHistory = Array.from({ length: 35 }, (_, idx) => ({
    status: 'completed',
    submitted_at: new Date(nowMs - (idx + 1) * 86400000).toISOString()
  }));
  assert.equal(computeConsecutiveDayStreak(longHistory, nowMs), 35);
});

test('Weekly performance curve ignores in_progress drafts and leaves no-test days null', () => {
  const nowMs = Date.parse('2026-12-16T10:00:00Z'); // Wednesday
  const curve = computeWeeklyPerformanceCurve([
    { status: 'submitted', submitted_at: '2026-12-14T10:00:00Z', percentage: 80 },
    { status: 'published', submitted_at: '2026-12-14T16:00:00Z', percentage: 90 },
    { status: 'in_progress', created_at: '2026-12-15T10:00:00Z', percentage: 0 }
  ], nowMs);

  const mon = curve.find((d) => d.day === 'Mon');
  const tue = curve.find((d) => d.day === 'Tue');
  assert.equal(mon.score, 85);
  assert.equal(mon.attempts, 2);
  assert.equal(tue.score, null);
  assert.equal(tue.attempts, 0);
});

test('evaluateExamQuestions computes true accuracy and subject breakdown while skipping dropped questions', () => {
  const evalOut = evaluateExamQuestions({
    exam: { correct_marks: 4, negative_marks: 1, subject: 'Physics' },
    questions: [
      { id: 'q1', topic: 'Physics Mechanics', question_type: 'mcq_single', correct_answer: 'A' },
      { id: 'q2', topic: 'Chemistry Organic', question_type: 'mcq_single', correct_answer: 'B' },
      { id: 'q3', topic: 'Physics Optics', status: 'dropped', question_type: 'mcq_single', correct_answer: 'C' }
    ],
    answers: { q1: 'A', q2: 'A', q3: 'C' },
    questionStatuses: { q1: 30, q2: 45, q3: 10 }
  });

  assert.equal(evalOut.totalMarks, 8);
  assert.equal(evalOut.clampedScore, 3);
  assert.equal(evalOut.accuracy, 50);
  assert.equal(evalOut.subjectBreakdown.Physics.total_marks, 4);
  assert.equal(evalOut.subjectBreakdown.Physics.time_spent, 40);
  assert.equal(evalOut.subjectBreakdown.Chemistry.gained_marks, -1);
});

test('Proctoring physics: real RMS dBFS audio energy computed deterministically from PCM waveforms', () => {
  // Silence -> -100 dBFS floor, 0 RMS
  const silence = computeAudioAcousticMetrics(new Float32Array(256), new Uint8Array(128));
  assert.equal(silence.rms, 0);
  assert.equal(silence.dbfs, -100);

  // Full-scale square wave (rms = 1.0 -> 0.0 dBFS)
  const loudSamples = new Float32Array(128).fill(1.0);
  const loudBins = new Uint8Array(64).fill(200);
  const loud = computeAudioAcousticMetrics(loudSamples, loudBins);
  assert.equal(loud.rms, 1);
  assert.equal(loud.dbfs, 0);
  assert.ok(loud.confidence > silence.confidence);
});
