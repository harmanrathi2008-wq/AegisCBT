export function isOpenPublishedExamFallbackAllowed(examMetaRes, restrictionResults) {
  if (examMetaRes?.error || restrictionResults.some((result) => result?.error)) return false;

  const examStatus = String(examMetaRes?.data?.status || '').trim().toLowerCase();
  const isPublishedStatus = Boolean(examMetaRes?.data && ['published', 'active', 'live'].includes(examStatus));
  if (!isPublishedStatus) return false;

  return !restrictionResults.some((result) => result?.data?.length > 0);
}
