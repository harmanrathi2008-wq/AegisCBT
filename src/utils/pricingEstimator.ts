export type PlanTierId = 'simple-batch' | 'advanced-batch' | 'institutional-batch';

export interface CapacityEstimate {
  candidates: number;
  recommendedTierId: PlanTierId;
  recommendedTierName: string;
  concurrentStreams: number;
  estimatedAnnualTotalInr: number | null;
  formattedAnnualCost: string;
  shiftRecommendation: string;
}

/**
 * Pure institutional batch estimator using published HRTA public tier rates.
 */
export function estimateInstitutionalPlan(rawCandidates: number): CapacityEstimate {
  const candidates = Math.max(500, Math.min(50000, Math.round(rawCandidates / 500) * 500));

  let recommendedTierId: PlanTierId = 'simple-batch';
  let recommendedTierName = 'Simple Batch';
  let estimatedAnnualTotalInr: number | null = candidates * 1000;
  let shiftRecommendation = 'Single shift window';

  if (candidates >= 5000) {
    recommendedTierId = 'institutional-batch';
    recommendedTierName = 'Institutional Tier';
    estimatedAnnualTotalInr = null;
    shiftRecommendation = candidates >= 20000 ? 'Multi-zone staggered shifts' : 'Multi-hall parallel shifts';
  } else if (candidates >= 1500) {
    recommendedTierId = 'advanced-batch';
    recommendedTierName = 'Advanced Batch';
    estimatedAnnualTotalInr = candidates * 1500;
    shiftRecommendation = 'Dual-shift synchronized delivery';
  }

  const concurrentStreams = Math.min(candidates, Math.max(250, Math.round(candidates * 0.4)));
  const formattedAnnualCost =
    estimatedAnnualTotalInr === null
      ? 'Custom Institutional Quote'
      : `₹${estimatedAnnualTotalInr.toLocaleString('en-IN')}`;

  return {
    candidates,
    recommendedTierId,
    recommendedTierName,
    concurrentStreams,
    estimatedAnnualTotalInr,
    formattedAnnualCost,
    shiftRecommendation,
  };
}
