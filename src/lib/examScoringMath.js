/**
 * Client-side exam evaluation math helpers kept 1:1 aligned with
 * services/securityHardeningHelpers.js (backend authoritative grading).
 */

export function parseNumericalRangeSafe(rawAnswer) {
  if (rawAnswer === null || rawAnswer === undefined) return null;
  const str = String(rawAnswer).trim();
  if (!str) return null;

  const toMatch = str.match(/^(-?\d+(?:\.\d+)?)\s+to\s+(-?\d+(?:\.\d+)?)$/i);
  if (toMatch) {
    const a = parseFloat(toMatch[1]);
    const b = parseFloat(toMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }

  const dashMatch = str.match(/^(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)$/);
  if (dashMatch) {
    const a = parseFloat(dashMatch[1]);
    const b = parseFloat(dashMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }

  return null;
}

export function computeMcqMultiplePartialScore(numSelectedCorrect, numTotalCorrect, posMarks) {
  const maxMarks = Number(posMarks) || 4;
  if (numTotalCorrect <= 0 || numSelectedCorrect <= 0) return 0;
  if (numSelectedCorrect >= numTotalCorrect) return maxMarks;

  if (maxMarks === 4) {
    if (numTotalCorrect === 2 && numSelectedCorrect === 1) return 2;
    if (numTotalCorrect === 3) return numSelectedCorrect === 1 ? 1 : 3;
    if (numTotalCorrect === 4) return numSelectedCorrect;
  }
  return Math.round(((numSelectedCorrect / numTotalCorrect) * maxMarks) * 100) / 100;
}
