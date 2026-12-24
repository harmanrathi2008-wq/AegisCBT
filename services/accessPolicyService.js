/**
 * HRTA Portal — Deterministic Central Access Policy Engine
 * Hierarchy: Global Policy -> Batch Tier Policy -> Student Override -> Effective Policy
 */

import {
  setBoundedMapEntry,
  distributedGetJson,
  distributedSetJson,
  distributedDel,
  isRedisConfigured
} from './distributedStore.js';
import { sanitizeForLog } from './securityUtils.js';

const DEFAULT_GLOBAL_POLICY = {
  ai_chat_enabled: true,
  ai_daily_limit: 50,
  ai_hourly_limit: 15,
  ai_minute_limit: 3,
  exams_enabled: true,
  assignments_enabled: true,
  study_materials_enabled: true,
  proctoring_strictness: 'standard'
};

const BATCH_TIER_PRIORITY = {
  ULTRA_ADVANCED: 3,
  ADVANCED: 2,
  NORMAL: 1
};

const STRICTNESS_PRIORITY = {
  strict: 3,
  standard: 2,
  relaxed: 1
};

const GLOBAL_POLICY_TTL_MS = 60 * 1000;
const STUDENT_POLICY_TTL_MS = 30 * 1000;
const MAX_STUDENT_POLICY_CACHE = 150_000;
const MAX_IN_FLIGHT_POLICY_LOADS = 150_000;

let cachedGlobalPolicy = null;
let cachedGlobalPolicyExpiresAt = 0;
let inFlightGlobalPolicy = null;
const studentPolicyCache = new Map();
const inFlightStudentPolicies = new Map();
const policyCacheCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, record] of studentPolicyCache) {
    if (!record || record.expiresAt <= now) studentPolicyCache.delete(key);
  }
}, STUDENT_POLICY_TTL_MS);
if (typeof policyCacheCleanupTimer.unref === 'function') policyCacheCleanupTimer.unref();

export function invalidateAccessPolicyCache(studentId = null) {
  if (studentId) {
    const cleanId = String(studentId);
    studentPolicyCache.delete(cleanId);
    if (isRedisConfigured()) {
      distributedDel(`policy:student:v1:${cleanId}`).catch(() => {});
    }
  } else {
    cachedGlobalPolicy = null;
    cachedGlobalPolicyExpiresAt = 0;
    studentPolicyCache.clear();
    if (isRedisConfigured()) {
      distributedDel('policy:global:v1').catch(() => {});
    }
  }
}

/**
 * Fetch global system policy with L1+Redis TTL cache, in-flight coalescing, and safe fallback
 */
export async function getGlobalPolicy(supabaseAdmin) {
  if (!supabaseAdmin) return DEFAULT_GLOBAL_POLICY;

  const now = Date.now();
  if (cachedGlobalPolicy && now < cachedGlobalPolicyExpiresAt) {
    return cachedGlobalPolicy;
  }

  if (inFlightGlobalPolicy) {
    return inFlightGlobalPolicy;
  }

  inFlightGlobalPolicy = (async () => {
    if (isRedisConfigured()) {
      try {
        const remote = await distributedGetJson('policy:global:v1');
        if (remote && typeof remote === 'object') {
          cachedGlobalPolicy = remote;
          cachedGlobalPolicyExpiresAt = Date.now() + GLOBAL_POLICY_TTL_MS;
          return remote;
        }
      } catch (_) {}
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('system_policies')
        .select('ai_chat_enabled, ai_daily_limit, ai_hourly_limit, ai_minute_limit, exams_enabled, assignments_enabled, study_materials_enabled, proctoring_strictness')
        .eq('id', 'GLOBAL_DEFAULT')
        .maybeSingle();

      if (!error && data) {
        const resolved = {
          ai_chat_enabled: data.ai_chat_enabled ?? true,
          ai_daily_limit: data.ai_daily_limit ?? 50,
          ai_hourly_limit: data.ai_hourly_limit ?? 15,
          ai_minute_limit: data.ai_minute_limit ?? 3,
          exams_enabled: data.exams_enabled ?? true,
          assignments_enabled: data.assignments_enabled ?? true,
          study_materials_enabled: data.study_materials_enabled ?? true,
          proctoring_strictness: data.proctoring_strictness ?? 'standard'
        };
        cachedGlobalPolicy = resolved;
        cachedGlobalPolicyExpiresAt = Date.now() + GLOBAL_POLICY_TTL_MS;
        if (isRedisConfigured()) {
          distributedSetJson('policy:global:v1', resolved, Math.ceil(GLOBAL_POLICY_TTL_MS / 1000)).catch(() => {});
        }
        return resolved;
      }
    } catch (err) {
      console.warn('[AccessPolicy] Failed to load global policy from DB, using defaults:', err.message);
    }

    return DEFAULT_GLOBAL_POLICY;
  })().finally(() => {
    inFlightGlobalPolicy = null;
  });

  return inFlightGlobalPolicy;
}

/**
 * Deterministically resolve batch policies across multiple enrolled batches.
 * Missing/unset batch policy fields return null so they cleanly fall through to GLOBAL_POLICY.
 */
export function resolveMultiBatchPolicy(batchList) {
  if (!batchList || batchList.length === 0) return null;

  // Sort batches by tier priority descending
  const sorted = [...batchList].sort((a, b) => {
    const pA = BATCH_TIER_PRIORITY[a.batch_type] || 1;
    const pB = BATCH_TIER_PRIORITY[b.batch_type] || 1;
    return pB - pA;
  });

  const highestTier = sorted[0].batch_type || 'NORMAL';
  const highestTierBatches = sorted.filter(b => (b.batch_type || 'NORMAL') === highestTier);

  // 1. Quotas: governed by highest-tier batches (MAX quota among highest tier; null if unset)
  let maxDaily = null;
  let maxHourly = null;
  let maxMinute = null;

  highestTierBatches.forEach(b => {
    const p = b.policy || {};
    if (p.ai_daily_limit !== undefined && p.ai_daily_limit !== null) {
      const val = Number(p.ai_daily_limit);
      if (Number.isFinite(val)) maxDaily = maxDaily === null ? val : Math.max(maxDaily, val);
    }
    if (p.ai_hourly_limit !== undefined && p.ai_hourly_limit !== null) {
      const val = Number(p.ai_hourly_limit);
      if (Number.isFinite(val)) maxHourly = maxHourly === null ? val : Math.max(maxHourly, val);
    }
    if (p.ai_minute_limit !== undefined && p.ai_minute_limit !== null) {
      const val = Number(p.ai_minute_limit);
      if (Number.isFinite(val)) maxMinute = maxMinute === null ? val : Math.max(maxMinute, val);
    }
  });

  // 2. Feature Booleans: Entitlement OR logic across batches that explicitly define each flag
  const resolveBoolOr = (field) => {
    let seenExplicit = false;
    for (const b of sorted) {
      const val = b.policy?.[field];
      if (typeof val === 'boolean') {
        seenExplicit = true;
        if (val === true) return true;
      }
    }
    return seenExplicit ? false : null;
  };

  const anyAiChat = resolveBoolOr('ai_chat_enabled');
  const anyExams = resolveBoolOr('exams_enabled');
  const anyAssignments = resolveBoolOr('assignments_enabled');
  const anyMaterials = resolveBoolOr('study_materials_enabled');
  const anyAdvanced = sorted.some(b => b.batch_type === 'ADVANCED' || b.batch_type === 'ULTRA_ADVANCED' || b.policy?.advanced_access === true);

  // 3. Proctoring Strictness: Strictest explicitly configured policy wins (null if none defined)
  let maxStrictnessVal = 0;
  let resolvedStrictness = null;

  sorted.forEach(b => {
    const rawStrictness = b.policy?.proctoring_strictness;
    const sVal = typeof rawStrictness === 'string' ? STRICTNESS_PRIORITY[rawStrictness] : undefined;
    if (sVal !== undefined && sVal > maxStrictnessVal) {
      maxStrictnessVal = sVal;
      resolvedStrictness = rawStrictness;
    }
  });

  return {
    ai_chat_enabled: anyAiChat,
    ai_daily_limit: maxDaily,
    ai_hourly_limit: maxHourly,
    ai_minute_limit: maxMinute,
    exams_enabled: anyExams,
    assignments_enabled: anyAssignments,
    study_materials_enabled: anyMaterials,
    advanced_access: anyAdvanced,
    proctoring_strictness: resolvedStrictness,
    primaryBatchTitle: sorted[0].title,
    primaryBatchType: highestTier
  };
}

/**
 * Calculate authoritative effective policy for a student
 * @param {string} studentId - Student UUID
 * @param {Object} supabaseAdmin - Supabase Admin Client
 */
export async function getEffectivePolicyForStudent(studentId, supabaseAdmin, { bypassCache = false } = {}) {
  if (!studentId) {
    return { ...DEFAULT_GLOBAL_POLICY, advanced_access: false, source: { global: true } };
  }

  const cacheKey = String(studentId);
  const now = Date.now();
  if (!bypassCache && supabaseAdmin) {
    const cached = studentPolicyCache.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return cached.value;
    }
    if (inFlightStudentPolicies.has(cacheKey)) {
      return inFlightStudentPolicies.get(cacheKey);
    }
  }

  const loadPromise = (async () => {
    if (!bypassCache && supabaseAdmin && isRedisConfigured()) {
      try {
        const remote = await distributedGetJson(`policy:student:v1:${cacheKey}`);
        if (remote && typeof remote === 'object' && remote.studentId) {
          setBoundedMapEntry(
            studentPolicyCache,
            cacheKey,
            { value: remote, expiresAt: Date.now() + STUDENT_POLICY_TTL_MS },
            MAX_STUDENT_POLICY_CACHE
          );
          return remote;
        }
      } catch (_) {}
    }

    const globalPolicy = await getGlobalPolicy(supabaseAdmin);

    let batchPolicy = null;
    let studentOverride = null;

    if (supabaseAdmin) {
      try {
        // Run student override + active batch enrollments in parallel instead of sequentially
        const [overrideRes, enrollmentRes] = await Promise.all([
          supabaseAdmin
            .from('student_policy_overrides')
            .select('ai_chat_enabled, ai_daily_limit, ai_hourly_limit, ai_minute_limit, exams_enabled, assignments_enabled, study_materials_enabled, proctoring_strictness, advanced_access')
            .eq('student_id', studentId)
            .maybeSingle(),
          supabaseAdmin
            .from('student_batch_enrollments')
            .select(`
              batch_id,
              expires_at,
              batches (
                id,
                title,
                batch_type,
                batch_policies (*)
              )
            `)
            .eq('student_id', studentId)
            .eq('status', 'active')
        ]);

        studentOverride = overrideRes.data || null;
        const enrollments = enrollmentRes.data;

        if (enrollments && enrollments.length > 0) {
          const nowTs = Date.now();
          const batchList = enrollments
            .filter(e => e.batches && (!e.expires_at || new Date(e.expires_at).getTime() > nowTs))
            .map(e => {
              const rawPolicy = Array.isArray(e.batches.batch_policies)
                ? e.batches.batch_policies[0]
                : e.batches.batch_policies;
              return {
                id: e.batches.id,
                title: e.batches.title,
                batch_type: e.batches.batch_type || 'NORMAL',
                policy: rawPolicy || {}
              };
            });

          batchPolicy = resolveMultiBatchPolicy(batchList);
        }
      } catch (err) {
        console.warn('[AccessPolicy] Error resolving policy for student:', sanitizeForLog(studentId, 100), sanitizeForLog(err?.message, 200));
      }
    }

    // 3. Deterministic Hierarchy Cascade
    const resolveField = (fieldName, defaultValue) => {
      if (studentOverride && studentOverride[fieldName] !== null && studentOverride[fieldName] !== undefined) {
        return { value: studentOverride[fieldName], source: 'STUDENT_OVERRIDE' };
      }
      if (batchPolicy && batchPolicy[fieldName] !== null && batchPolicy[fieldName] !== undefined) {
        return { value: batchPolicy[fieldName], source: `BATCH_POLICY (${batchPolicy.primaryBatchType})` };
      }
      return { value: globalPolicy[fieldName] ?? defaultValue, source: 'GLOBAL_POLICY' };
    };

    const aiChat = resolveField('ai_chat_enabled', true);
    const aiDaily = resolveField('ai_daily_limit', 50);
    const aiHourly = resolveField('ai_hourly_limit', 15);
    const aiMinute = resolveField('ai_minute_limit', 3);
    const exams = resolveField('exams_enabled', true);
    const assignments = resolveField('assignments_enabled', true);
    const materials = resolveField('study_materials_enabled', true);
    const strictness = resolveField('proctoring_strictness', 'standard');
    const advanced = resolveField('advanced_access', false);

    const effective = {
      studentId,
      aiChatEnabled: aiChat.value,
      aiDailyLimit: aiDaily.value,
      aiHourlyLimit: aiHourly.value,
      aiMinuteLimit: aiMinute.value,
      examsEnabled: exams.value,
      assignmentsEnabled: assignments.value,
      studyMaterialsEnabled: materials.value,
      advancedAccess: advanced.value,
      proctoringStrictness: strictness.value,
      source: {
        aiChat: aiChat.source,
        aiDailyLimit: aiDaily.source,
        aiHourlyLimit: aiHourly.source,
        aiMinuteLimit: aiMinute.source,
        exams: exams.source,
        assignments: assignments.source,
        studyMaterials: materials.source,
        advancedAccess: advanced.source,
        proctoringStrictness: strictness.source
      }
    };

    if (supabaseAdmin) {
      setBoundedMapEntry(
        studentPolicyCache,
        cacheKey,
        { value: effective, expiresAt: Date.now() + STUDENT_POLICY_TTL_MS },
        MAX_STUDENT_POLICY_CACHE
      );
      if (isRedisConfigured()) {
        distributedSetJson(
          `policy:student:v1:${cacheKey}`,
          effective,
          Math.ceil(STUDENT_POLICY_TTL_MS / 1000)
        ).catch(() => {});
      }
    }

    return effective;
  })().finally(() => {
    inFlightStudentPolicies.delete(cacheKey);
  });

  if (!bypassCache && supabaseAdmin) {
    if (inFlightStudentPolicies.size < MAX_IN_FLIGHT_POLICY_LOADS) {
      inFlightStudentPolicies.set(cacheKey, loadPromise);
    }
  }
  return loadPromise;
}
