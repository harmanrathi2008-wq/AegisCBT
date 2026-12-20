-- AegisCBT Migration 52: serialized audit v2, outage recovery, and session fencing.
-- Safe to re-run. Apply before deploying code that uses the new RPCs.
BEGIN;

ALTER TABLE IF EXISTS public.signed_audit_logs
  ADD COLUMN IF NOT EXISTS hash_version SMALLINT NOT NULL DEFAULT 1;

ALTER TABLE IF EXISTS public.exam_results
  ADD COLUMN IF NOT EXISTS active_session_jti TEXT,
  ADD COLUMN IF NOT EXISTS center_code TEXT,
  ADD COLUMN IF NOT EXISTS marks_adjustments JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_exam_results_active_session
  ON public.exam_results (exam_id, student_id)
  WHERE status = 'in_progress';

CREATE TABLE IF NOT EXISTS public.exam_outage_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  center_code TEXT,
  added_minutes INTEGER NOT NULL CHECK (added_minutes BETWEEN 1 AND 120),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  affected_count INTEGER NOT NULL DEFAULT 0 CHECK (affected_count >= 0),
  granted_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_exam_outage_events_exam_created
  ON public.exam_outage_events (exam_id, created_at DESC);

ALTER TABLE public.exam_outage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.exam_outage_events FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS exam_outage_events_service_role_all ON public.exam_outage_events;
CREATE POLICY exam_outage_events_service_role_all
  ON public.exam_outage_events FOR ALL TO service_role
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON public.exam_outage_events TO service_role;

-- The API exposes event reads only after verifyAdminJWT. Direct client roles have no access.
CREATE OR REPLACE FUNCTION public.bulk_extend_exam_time(
  p_exam_id UUID,
  p_add_minutes INTEGER,
  p_reason TEXT,
  p_center_code TEXT,
  p_granted_by TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reason TEXT := left(trim(coalesce(p_reason, '')), 200);
  v_center_code TEXT := nullif(trim(coalesce(p_center_code, '')), '');
  v_granted_by TEXT := nullif(trim(coalesce(p_granted_by, '')), '');
  v_affected_count INTEGER := 0;
BEGIN
  IF p_exam_id IS NULL THEN
    RAISE EXCEPTION 'examId is required' USING ERRCODE = '22023';
  END IF;
  IF p_add_minutes IS NULL OR p_add_minutes < 1 OR p_add_minutes > 120 THEN
    RAISE EXCEPTION 'addMinutes must be between 1 and 120' USING ERRCODE = '22023';
  END IF;
  IF v_reason = '' THEN
    RAISE EXCEPTION 'reason is required' USING ERRCODE = '22023';
  END IF;
  IF v_granted_by IS NULL THEN
    RAISE EXCEPTION 'grantedBy is required' USING ERRCODE = '22023';
  END IF;

  PERFORM er.id
    FROM public.exam_results AS er
   WHERE er.exam_id = p_exam_id
     AND er.status = 'in_progress'
     AND (v_center_code IS NULL OR er.center_code = v_center_code)
   FOR UPDATE;

  IF EXISTS (
    SELECT 1
      FROM public.exam_results AS er
     WHERE er.exam_id = p_exam_id
       AND er.status = 'in_progress'
       AND (v_center_code IS NULL OR er.center_code = v_center_code)
       AND CASE
         WHEN coalesce(er.marks_adjustments #>> '{accommodations,extraTimeMinutes}', '') = ''
           THEN p_add_minutes > 180
         WHEN coalesce(er.marks_adjustments #>> '{accommodations,extraTimeMinutes}', '') ~ '^[0-9]{1,3}$'
           THEN (er.marks_adjustments #>> '{accommodations,extraTimeMinutes}')::INTEGER + p_add_minutes > 180
         ELSE TRUE
       END
  ) THEN
    RAISE EXCEPTION 'Requested extension would exceed the 180-minute cumulative cap for one or more active attempts'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.exam_results AS er
  SET marks_adjustments = jsonb_set(
    CASE WHEN jsonb_typeof(er.marks_adjustments) = 'object'
      THEN er.marks_adjustments ELSE '{}'::jsonb END,
    '{accommodations}',
    (CASE WHEN jsonb_typeof(er.marks_adjustments->'accommodations') = 'object'
        THEN er.marks_adjustments->'accommodations' ELSE '{}'::jsonb END)
      || jsonb_build_object(
        'extraTimeMinutes',
          (CASE
            WHEN coalesce(er.marks_adjustments #>> '{accommodations,extraTimeMinutes}', '') ~ '^[0-9]{1,3}$'
              THEN (er.marks_adjustments #>> '{accommodations,extraTimeMinutes}')::INTEGER
            ELSE 0
          END) + p_add_minutes,
        'extensionHistory',
          (SELECT coalesce(jsonb_agg(recent.value ORDER BY recent.ordinality), '[]'::jsonb)
           FROM (
             SELECT history.value, history.ordinality
             FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(er.marks_adjustments #> '{accommodations,extensionHistory}') = 'array'
                 THEN er.marks_adjustments #> '{accommodations,extensionHistory}' ELSE '[]'::jsonb END
             ) WITH ORDINALITY AS history(value, ordinality)
             WHERE history.ordinality > greatest(
               jsonb_array_length(CASE WHEN jsonb_typeof(er.marks_adjustments #> '{accommodations,extensionHistory}') = 'array'
                 THEN er.marks_adjustments #> '{accommodations,extensionHistory}' ELSE '[]'::jsonb END) - 9,
               0
             )
           ) AS recent)
          || jsonb_build_array(jsonb_build_object(
            'addedMinutes', p_add_minutes,
            'newTotalExtraMinutes',
              (CASE
                WHEN coalesce(er.marks_adjustments #>> '{accommodations,extraTimeMinutes}', '') ~ '^[0-9]{1,3}$'
                  THEN (er.marks_adjustments #>> '{accommodations,extraTimeMinutes}')::INTEGER
                ELSE 0
              END) + p_add_minutes,
            'reason', v_reason,
            'grantedBy', v_granted_by,
            'grantedAt', clock_timestamp()
          ))
      ),
    true
  )
  WHERE er.exam_id = p_exam_id
    AND er.status = 'in_progress'
    AND (v_center_code IS NULL OR er.center_code = v_center_code)
    AND (CASE
      WHEN coalesce(er.marks_adjustments #>> '{accommodations,extraTimeMinutes}', '') ~ '^[0-9]{1,3}$'
        THEN (er.marks_adjustments #>> '{accommodations,extraTimeMinutes}')::INTEGER
      ELSE 0
    END) + p_add_minutes <= 180;

  GET DIAGNOSTICS v_affected_count = ROW_COUNT;

  INSERT INTO public.exam_outage_events (
    exam_id, center_code, added_minutes, reason, affected_count, granted_by
  ) VALUES (
    p_exam_id, v_center_code, p_add_minutes, v_reason, v_affected_count, v_granted_by
  );

  RETURN jsonb_build_object(
    'exam_id', p_exam_id,
    'center_code', v_center_code,
    'added_minutes', p_add_minutes,
    'affected_count', v_affected_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_extend_exam_time(UUID, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_extend_exam_time(UUID, INTEGER, TEXT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_exam_session_jti(
  p_exam_id UUID,
  p_student_id UUID,
  p_draft_id UUID,
  p_jti TEXT,
  p_allow_rotate BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_previous_jti TEXT;
BEGIN
  IF p_exam_id IS NULL OR p_student_id IS NULL OR p_draft_id IS NULL
     OR p_jti IS NULL OR p_jti !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid exam session claim' USING ERRCODE = '22023';
  END IF;

  SELECT active_session_jti INTO v_previous_jti
    FROM public.exam_results
   WHERE id = p_draft_id
     AND exam_id = p_exam_id
     AND student_id = p_student_id
     AND status = 'in_progress'
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'attempt_not_active');
  END IF;
  IF v_previous_jti IS NOT NULL AND v_previous_jti <> p_jti AND NOT coalesce(p_allow_rotate, false) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'session_superseded');
  END IF;

  UPDATE public.exam_results SET active_session_jti = p_jti WHERE id = p_draft_id;
  RETURN jsonb_build_object(
    'claimed', true,
    'rotated', v_previous_jti IS NOT NULL AND v_previous_jti <> p_jti,
    'previous_jti', v_previous_jti
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_exam_session_jti(UUID, UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_exam_session_jti(UUID, UUID, UUID, TEXT, BOOLEAN) TO service_role;

-- Postgres advisory serialization plus head comparison makes Redis optional without
-- allowing two application pods to commit branches from the same audit head.
CREATE OR REPLACE FUNCTION public.append_signed_audit_batch(p_records JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_record JSONB;
  v_expected_signature TEXT := '';
  v_expected_hash TEXT := '';
  v_previous_signature TEXT;
  v_previous_hash TEXT;
  v_count INTEGER := 0;
  v_head_signature TEXT := '';
  v_head_hash TEXT := '';
  v_inserted_seq BIGINT;
  v_inserted_seq_nums BIGINT[] := ARRAY[]::BIGINT[];
BEGIN
  IF jsonb_typeof(p_records) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Audit batch must be an array of 1 to 50 records' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_records) < 1 OR jsonb_array_length(p_records) > 50 THEN
    RAISE EXCEPTION 'Audit batch must be an array of 1 to 50 records' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('aegiscbt_audit_chain'));
  SELECT coalesce(signature, ''), coalesce(entry_hash, '')
    INTO v_expected_signature, v_expected_hash
    FROM public.signed_audit_logs
   ORDER BY seq_num DESC
   LIMIT 1;
  v_expected_signature := coalesce(v_expected_signature, '');
  v_expected_hash := coalesce(v_expected_hash, '');

  FOR v_record IN SELECT item.value FROM jsonb_array_elements(p_records) WITH ORDINALITY AS item(value, ordinal)
  LOOP
    v_previous_signature := coalesce(v_record->>'previous_signature', '');
    v_previous_hash := coalesce(v_record->>'prev_hash', '');
    IF v_previous_signature <> v_expected_signature OR v_previous_hash <> v_expected_hash THEN
      RAISE EXCEPTION 'AUDIT_CHAIN_HEAD_CHANGED' USING ERRCODE = '40001';
    END IF;
    IF coalesce((v_record->>'hash_version')::SMALLINT, 0) <> 2
       OR nullif(v_record->>'created_at', '') IS NULL
       OR nullif(v_record->>'entry_hash', '') IS NULL
       OR nullif(v_record->>'signature', '') IS NULL THEN
      RAISE EXCEPTION 'Invalid audit v2 record' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.signed_audit_logs (
      event_type, description, user_id, ip_address, user_agent,
      previous_signature, signature, prev_hash, entry_hash, hash_version, created_at
    ) VALUES (
      coalesce(v_record->>'event_type', 'UNKNOWN'),
      coalesce(v_record->>'description', ''),
      nullif(v_record->>'user_id', '')::UUID,
      coalesce(v_record->>'ip_address', 'Unknown'),
      coalesce(v_record->>'user_agent', 'Unknown'),
      v_previous_signature,
      v_record->>'signature',
      v_previous_hash,
      v_record->>'entry_hash',
      2,
      (v_record->>'created_at')::TIMESTAMPTZ
    ) RETURNING seq_num INTO v_inserted_seq;

    v_inserted_seq_nums := array_append(v_inserted_seq_nums, v_inserted_seq);
    v_expected_signature := v_record->>'signature';
    v_expected_hash := v_record->>'entry_hash';
    v_count := v_count + 1;
  END LOOP;

  v_head_signature := v_expected_signature;
  v_head_hash := v_expected_hash;
  RETURN jsonb_build_object(
    'inserted_count', v_count,
    'seq_nums', to_jsonb(v_inserted_seq_nums),
    'head_signature', v_head_signature,
    'head_hash', v_head_hash
  );
END;
$$;

REVOKE ALL ON FUNCTION public.append_signed_audit_batch(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_signed_audit_batch(JSONB) TO service_role;

COMMIT;
