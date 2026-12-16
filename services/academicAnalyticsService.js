/**
 * Pure Academic Analytics & Real-Math Engine (Zero-Fake Guarantees)
 * ============================================================================
 * Shared server/test domain logic for:
 *   - True objective accuracy: correct / (correct + wrong) * 100 (null if 0 attempted)
 *   - Competition ranking (1, 1, 3) with tie-breakers (percentage, raw score, duration, timestamp)
 *   - Standard cohort percentile: 100 * (candidates with score <= target) / total
 *   - Batch student ranking strictly across students with >= 1 completed batch exam
 *   - Unbroken daily study streaks strictly from completed submission timestamps
 *   - Weekly performance curve (null for days with zero completed tests)
 */

const COMPLETED_STATUSES = new Set(['submitted', 'completed', 'published', 'reviewed']);

export function isCompletedExamStatus(status) {
  return COMPLETED_STATUSES.has(String(status || '').trim().toLowerCase());
}

export function normalizeSubjectLabel(rawTopic, examSubject = 'General') {
  const raw = String(rawTopic || examSubject || 'General').trim();
  if (!raw) return 'General';
  const lower = raw.toLowerCase();
  if (lower.includes('phys')) return 'Physics';
  if (lower.includes('chem')) return 'Chemistry';
  if (lower.includes('math')) return 'Mathematics';
  if (lower.includes('bio')) return 'Biology';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * True objective accuracy over attempted questions.
 * Returns null (not 0 and not score %) when zero questions have been attempted.
 */
export function computeAccuracyPercentage(correctCount, wrongCount) {
  const c = Math.max(0, Number(correctCount) || 0);
  const w = Math.max(0, Number(wrongCount) || 0);
  const attempted = c + w;
  if (attempted <= 0) return null;
  return Math.round((c / attempted) * 1000) / 10;
}

/**
 * Computes overall accuracy across completed exam results only.
 * Ignores in_progress/blocked drafts. Returns null if no graded attempts exist.
 */
export function computeAccuracyAcrossResults(results = []) {
  let totalCorrect = 0;
  let totalWrong = 0;

  for (const r of Array.isArray(results) ? results : []) {
    if (!r || !isCompletedExamStatus(r.status)) continue;
    totalCorrect += Math.max(0, Number(r.correct_count) || 0);
    totalWrong += Math.max(0, Number(r.wrong_count) || 0);
  }

  return computeAccuracyPercentage(totalCorrect, totalWrong);
}

function resolveResultElapsedMs(row) {
  if (!row?.started_at) return Number.POSITIVE_INFINITY;
  const endStr = row.submitted_at || row.completed_at;
  if (!endStr) return Number.POSITIVE_INFINITY;
  const start = new Date(row.started_at).getTime();
  const end = new Date(endStr).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return Number.POSITIVE_INFINITY;
  }
  return end - start;
}

function resolveResultTimestampMs(row) {
  const ts = new Date(row?.submitted_at || row?.completed_at || row?.created_at || 0).getTime();
  return Number.isFinite(ts) ? ts : Number.MAX_SAFE_INTEGER;
}

function resolveNumericPercentage(row) {
  if (row?.percentage != null && Number.isFinite(Number(row.percentage))) {
    return Number(row.percentage);
  }
  const score = Number(row?.total_score ?? row?.score);
  const max = Number(row?.total_marks);
  if (Number.isFinite(score) && Number.isFinite(max) && max > 0) {
    return Math.round((Math.max(0, score) / max) * 10000) / 100;
  }
  return 0;
}

function resolveNumericScore(row) {
  const s = Number(row?.total_score ?? row?.score ?? 0);
  return Number.isFinite(s) ? s : 0;
}

/**
 * Sorts results deterministically and assigns tie-aware competition ranks (1, 1, 3)
 * and standard NTA cohort percentiles.
 */
export function computeCompetitionLeaderboard(results = []) {
  const rows = (Array.isArray(results) ? results : []).filter(Boolean);
  if (rows.length === 0) return [];

  const decorated = rows.map((row) => ({
    row,
    pct: resolveNumericPercentage(row),
    score: resolveNumericScore(row),
    elapsedMs: resolveResultElapsedMs(row),
    tsMs: resolveResultTimestampMs(row)
  }));

  decorated.sort((a, b) => {
    if (Math.abs(b.pct - a.pct) > 1e-6) return b.pct - a.pct;
    if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score;
    if (a.elapsedMs !== b.elapsedMs) return a.elapsedMs - b.elapsedMs;
    return a.tsMs - b.tsMs;
  });

  const total = decorated.length;
  let currentRank = 1;

  return decorated.map((item, idx) => {
    if (idx > 0) {
      const prev = decorated[idx - 1];
      const samePct = Math.abs(prev.pct - item.pct) <= 1e-6;
      const sameScore = Math.abs(prev.score - item.score) <= 1e-6;
      if (!samePct || !sameScore) {
        currentRank = idx + 1;
      }
    }

    // Standard cohort percentile: percentage of candidates whose score <= candidate's score
    let lessOrEqual = 0;
    for (const peer of decorated) {
      if (peer.pct < item.pct - 1e-6) {
        lessOrEqual++;
      } else if (Math.abs(peer.pct - item.pct) <= 1e-6 && peer.score <= item.score + 1e-6) {
        lessOrEqual++;
      }
    }
    const percentile = Math.round(((lessOrEqual / total) * 100) * 100) / 100;

    return {
      ...item.row,
      rank: currentRank,
      percentile
    };
  });
}

/**
 * Builds a lookup Map<resultId, { rank, percentile }> across all completed/published
 * attempts of an exam so result publishing computes exact cohort standings.
 */
export function computeCohortStandings(results = []) {
  const cohort = (Array.isArray(results) ? results : []).filter(
    (r) => r && (isCompletedExamStatus(r.status) || r.status === 'published')
  );
  const ranked = computeCompetitionLeaderboard(cohort);
  const map = new Map();
  for (const r of ranked) {
    if (r?.id != null) {
      map.set(String(r.id), { rank: r.rank, percentile: r.percentile });
    }
  }
  return map;
}

/**
 * Computes real rank of a student within a batch strictly from completed batch exam attempts.
 * Best completed attempt per (student, exam) is used so re-attempts do not inflate weighting.
 * Students with 0 completed exams receive rank: null (never an arbitrary #1).
 */
export function computeBatchStudentRank(batchExamResults = [], targetStudentId) {
  const bestPerStudentExam = new Map();

  for (const r of Array.isArray(batchExamResults) ? batchExamResults : []) {
    if (!r || !r.student_id || !r.exam_id || !isCompletedExamStatus(r.status)) continue;
    const sKey = String(r.student_id);
    const eKey = String(r.exam_id);
    const pct = resolveNumericPercentage(r);
    const score = resolveNumericScore(r);

    let studentExams = bestPerStudentExam.get(sKey);
    if (!studentExams) {
      studentExams = new Map();
      bestPerStudentExam.set(sKey, studentExams);
    }
    const prev = studentExams.get(eKey);
    if (!prev || pct > prev.pct || (Math.abs(pct - prev.pct) <= 1e-6 && score > prev.score)) {
      studentExams.set(eKey, { pct, score, tsMs: resolveResultTimestampMs(r) });
    }
  }

  const aggregates = [];
  for (const [studentId, examMap] of bestPerStudentExam.entries()) {
    const entries = Array.from(examMap.values());
    if (entries.length === 0) continue;
    const meanPct = entries.reduce((sum, e) => sum + e.pct, 0) / entries.length;
    const sumScore = entries.reduce((sum, e) => sum + e.score, 0);
    const earliestTs = Math.min(...entries.map((e) => e.tsMs));
    aggregates.push({
      id: studentId,
      student_id: studentId,
      percentage: Math.round(meanPct * 100) / 100,
      total_score: Math.round(sumScore * 100) / 100,
      completedExams: entries.length,
      created_at: earliestTs
    });
  }

  const ranked = computeCompetitionLeaderboard(aggregates);
  const target = targetStudentId
    ? ranked.find((item) => String(item.student_id) === String(targetStudentId))
    : null;

  return {
    rank: target ? target.rank : null,
    ratedStudentsCount: ranked.length,
    studentMeanPercentage: target ? target.percentage : null,
    standings: ranked
  };
}

/**
 * Computes consecutive calendar-day streak ending today or yesterday strictly
 * from completed exam submissions. No artificial 30-day cap and no forced 1-day fake streak.
 */
export function computeConsecutiveDayStreak(results = [], nowMs = Date.now()) {
  const activityDates = new Set();

  for (const r of Array.isArray(results) ? results : []) {
    if (!r || !isCompletedExamStatus(r.status)) continue;
    const tsRaw = r.submitted_at || r.completed_at || r.created_at;
    if (!tsRaw) continue;
    const d = new Date(tsRaw);
    if (!Number.isNaN(d.getTime())) {
      activityDates.add(d.toISOString().slice(0, 10));
    }
  }

  if (activityDates.size === 0) return 0;

  const oneDayMs = 86400000;
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const yesterdayStr = new Date(nowMs - oneDayMs).toISOString().slice(0, 10);

  let cursorMs;
  if (activityDates.has(todayStr)) {
    cursorMs = nowMs;
  } else if (activityDates.has(yesterdayStr)) {
    cursorMs = nowMs - oneDayMs;
  } else {
    return 0;
  }

  let streakDays = 0;
  while (true) {
    const key = new Date(cursorMs).toISOString().slice(0, 10);
    if (!activityDates.has(key)) break;
    streakDays += 1;
    cursorMs -= oneDayMs;
  }

  return streakDays;
}

/**
 * Computes Monday–Sunday weekly score trajectory strictly from completed submissions.
 * Days with 0 completed exams return score: null and attempts: 0 rather than fabricated 0%.
 */
export function computeWeeklyPerformanceCurve(results = [], nowMs = Date.now()) {
  const now = new Date(nowMs);
  const startOfWeek = new Date(now);
  const utcDay = now.getUTCDay();
  startOfWeek.setUTCDate(now.getUTCDate() - ((utcDay + 6) % 7));
  startOfWeek.setUTCHours(0, 0, 0, 0);

  const daysMap = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const buckets = { Mon: [], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [], Sun: [] };

  for (const r of Array.isArray(results) ? results : []) {
    if (!r || !isCompletedExamStatus(r.status)) continue;
    const tsRaw = r.submitted_at || r.completed_at || r.created_at;
    if (!tsRaw) continue;
    const rDate = new Date(tsRaw);
    if (Number.isNaN(rDate.getTime()) || rDate < startOfWeek) continue;
    if (rDate.getTime() > startOfWeek.getTime() + 7 * 86400000) continue;

    const dayIdx = (rDate.getUTCDay() + 6) % 7;
    const dayName = daysMap[dayIdx];
    buckets[dayName].push(resolveNumericPercentage(r));
  }

  return daysMap.map((day) => {
    const scores = buckets[day];
    if (scores.length === 0) {
      return { day, score: null, attempts: 0 };
    }
    const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    return { day, score: avg, attempts: scores.length };
  });
}
