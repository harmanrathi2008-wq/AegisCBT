-- Migration 60: Pin search_path on remaining security-sensitive RPCs and add atomic AI quota increment RPC

DO $$
BEGIN
  IF to_regprocedure('public.check_rate_limit(text, integer, integer)') IS NOT NULL THEN
    ALTER FUNCTION public.check_rate_limit(text, integer, integer) SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.prune_stale_active_sessions()') IS NOT NULL THEN
    ALTER FUNCTION public.prune_stale_active_sessions() SET search_path = public, pg_temp;
    REVOKE ALL ON FUNCTION public.prune_stale_active_sessions() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.prune_stale_active_sessions() TO service_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.increment_student_ai_quota_atomic(
  p_student_id UUID,
  p_today DATE,
  p_daily_quota INT DEFAULT NULL,
  p_effective_quota INT DEFAULT 30,
  p_lock_until TIMESTAMPTZ DEFAULT NULL,
  p_lock_reason TEXT DEFAULT NULL,
  p_min_count INT DEFAULT 0
)
RETURNS TABLE (
  queries_used INT,
  is_locked BOOLEAN,
  locked_until TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row RECORD;
BEGIN
  INSERT INTO public.student_ai_quotas AS q (
    student_id,
    daily_quota,
    queries_used,
    is_locked,
    locked_until,
    lock_reason,
    last_reset_date,
    updated_at
  )
  VALUES (
    p_student_id,
    p_daily_quota,
    GREATEST(0, COALESCE(p_min_count, 0)) + 1,
    (COALESCE(p_effective_quota, 0) > 0 AND (GREATEST(0, COALESCE(p_min_count, 0)) + 1) >= p_effective_quota),
    CASE
      WHEN COALESCE(p_effective_quota, 0) > 0 AND (GREATEST(0, COALESCE(p_min_count, 0)) + 1) >= p_effective_quota
      THEN p_lock_until
      ELSE NULL
    END,
    CASE
      WHEN COALESCE(p_effective_quota, 0) > 0 AND (GREATEST(0, COALESCE(p_min_count, 0)) + 1) >= p_effective_quota
      THEN p_lock_reason
      ELSE NULL
    END,
    p_today,
    NOW()
  )
  ON CONFLICT (student_id) DO UPDATE
  SET
    daily_quota = COALESCE(p_daily_quota, q.daily_quota),
    queries_used = GREATEST(
      CASE WHEN q.last_reset_date = p_today THEN COALESCE(q.queries_used, 0) ELSE 0 END,
      COALESCE(p_min_count, 0)
    ) + 1,
    is_locked = CASE
      WHEN COALESCE(p_effective_quota, 0) > 0 AND (
        GREATEST(
          CASE WHEN q.last_reset_date = p_today THEN COALESCE(q.queries_used, 0) ELSE 0 END,
          COALESCE(p_min_count, 0)
        ) + 1
      ) >= p_effective_quota
      THEN true
      ELSE false
    END,
    locked_until = CASE
      WHEN COALESCE(p_effective_quota, 0) > 0 AND (
        GREATEST(
          CASE WHEN q.last_reset_date = p_today THEN COALESCE(q.queries_used, 0) ELSE 0 END,
          COALESCE(p_min_count, 0)
        ) + 1
      ) >= p_effective_quota
      THEN p_lock_until
      ELSE NULL
    END,
    lock_reason = CASE
      WHEN COALESCE(p_effective_quota, 0) > 0 AND (
        GREATEST(
          CASE WHEN q.last_reset_date = p_today THEN COALESCE(q.queries_used, 0) ELSE 0 END,
          COALESCE(p_min_count, 0)
        ) + 1
      ) >= p_effective_quota
      THEN COALESCE(p_lock_reason, q.lock_reason)
      ELSE q.lock_reason
    END,
    last_reset_date = p_today,
    updated_at = NOW()
  RETURNING q.queries_used, q.is_locked, q.locked_until INTO v_row;

  RETURN QUERY SELECT v_row.queries_used, v_row.is_locked, v_row.locked_until;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_student_ai_quota_atomic(UUID, DATE, INT, INT, TIMESTAMPTZ, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_student_ai_quota_atomic(UUID, DATE, INT, INT, TIMESTAMPTZ, TEXT, INT) TO service_role;
