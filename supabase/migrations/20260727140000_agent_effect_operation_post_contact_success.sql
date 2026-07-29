-- ENG-193: let a post-contact operation record the success it actually observed.
--
-- `beginSubmission()` stamps `submission_started_at` and leaves the operation `claimed`. This function
-- then refused `claimed -> succeeded` for such an operation, so the only legal exits were `submitted`
-- (which requires an external id) or `indeterminate`. No handler takes the `submitted` path — the
-- media and content handlers carry a provider's resource id in the operation CHECKPOINT, not in the
-- `submitted` state machine — so every fenced operation did its real work, was rejected when it tried
-- to record that success, and was filed `indeterminate`. In production `generate_full_pipeline` never
-- advanced past `prepare` (the one step with no fence) and no fenced op has ever settled:
-- `generate-angles`, `select-angle`, `build-storyboard`, `generate-content`, all five media submit
-- ops, `publish_content`, and both inspection tools.
--
-- `succeeded` is dropped from the guard; `pending` and `failed` stay. That keeps the protection the
-- fence exists for, which is about the FAILURE path: a paid provider call that breaks after contact
-- has an outcome we do not know, so it must land `indeterminate` for reconciliation rather than a
-- clean retryable failure that could be re-driven and charged twice. Success is not an unknown
-- outcome — the only caller that can reach it is the live handler still holding the operation claim
-- token, which observed the provider's terminal result itself. Recording it is the truthful
-- transition, and refusing it does not make anything safer; it strands the work that was already paid
-- for.
--
-- Replacing an existing function PRESERVES its ACL on PG17, but the revoke/grant footer is repeated
-- below because it is idempotent and covers a signature change.

CREATE OR REPLACE FUNCTION public.transition_agent_effect_operation(
  p_effect_id uuid,
  p_operation_key text,
  p_expected_state text,
  p_new_state text,
  p_external_id text DEFAULT NULL,
  p_safe_result jsonb DEFAULT NULL,
  p_safe_error jsonb DEFAULT NULL,
  p_lease_seconds integer DEFAULT NULL,
  p_parent_claim_token uuid DEFAULT NULL,
  p_claim_token uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_effect agent_runtime.effects%ROWTYPE;
  v_operation agent_runtime.effect_operations%ROWTYPE;
BEGIN
  IF p_operation_key IS NULL OR length(btrim(p_operation_key)) = 0
     OR p_new_state IS NULL
     OR (p_safe_result IS NOT NULL AND octet_length(p_safe_result::text) > 32768)
     OR (p_lease_seconds IS NOT NULL AND (p_lease_seconds < 1 OR p_lease_seconds > 3600)) THEN
    RAISE EXCEPTION 'invalid effect operation transition' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_effect FROM agent_runtime.effects WHERE id = p_effect_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect not found' USING ERRCODE = 'P0002'; END IF;
  IF v_effect.state IS DISTINCT FROM 'claimed'
     OR p_parent_claim_token IS NULL
     OR v_effect.claim_token IS DISTINCT FROM p_parent_claim_token THEN
    RAISE EXCEPTION 'current parent claim authority required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_operation FROM agent_runtime.effect_operations
   WHERE effect_id = p_effect_id AND operation_key = p_operation_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'effect operation not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_operation.state IS DISTINCT FROM p_expected_state THEN
    RAISE EXCEPTION 'operation state mismatch: expected %, found %', p_expected_state, v_operation.state
      USING ERRCODE = '40001';
  END IF;
  IF p_expected_state = 'claimed'
     AND (p_claim_token IS NULL OR v_operation.claim_token IS DISTINCT FROM p_claim_token) THEN
    RAISE EXCEPTION 'effect operation claim token mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_expected_state = 'claimed' AND p_new_state = 'submitted'
     AND (v_operation.submission_started_at IS NULL
          OR p_external_id IS NULL OR length(btrim(p_external_id)) = 0) THEN
    RAISE EXCEPTION 'submitted operation requires begun submission and external id'
      USING ERRCODE = '22023';
  END IF;
  -- ENG-193: `succeeded` is deliberately absent. A post-contact operation may still not be reopened
  -- (`pending`) or called a clean failure (`failed`) — those outcomes are unknown and must reconcile
  -- through `indeterminate`. An observed success is known, so the handler may record it.
  IF p_expected_state = 'claimed' AND p_new_state IN ('pending','failed')
     AND v_operation.submission_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'post-contact operation outcome is indeterminate' USING ERRCODE = '23514';
  END IF;
  IF p_external_id IS NOT NULL
     AND NOT (p_expected_state = 'claimed' AND p_new_state = 'submitted') THEN
    RAISE EXCEPTION 'operation external id is immutable after submission' USING ERRCODE = '23514';
  END IF;
  IF NOT (
    (p_expected_state = 'claimed' AND p_new_state IN ('pending','submitted','succeeded','failed','indeterminate')) OR
    (p_expected_state = 'submitted' AND p_new_state IN ('succeeded','failed','indeterminate','cancel_requested')) OR
    (p_expected_state = 'cancel_requested' AND p_new_state IN ('cancelled','succeeded','failed','indeterminate')) OR
    (p_expected_state = 'indeterminate' AND p_new_state IN ('succeeded','failed','cancel_requested'))
  ) THEN
    RAISE EXCEPTION 'illegal operation transition % -> %', p_expected_state, p_new_state USING ERRCODE = '23514';
  END IF;
  UPDATE agent_runtime.effect_operations
     SET state = p_new_state,
         external_id = COALESCE(p_external_id, external_id),
         safe_result = COALESCE(p_safe_result, safe_result),
         safe_error = COALESCE(p_safe_error, safe_error),
         claim_token = CASE WHEN p_expected_state = 'claimed' THEN NULL ELSE claim_token END,
         lease_expires_at = CASE WHEN p_lease_seconds IS NULL THEN NULL
           ELSE now() + make_interval(secs => p_lease_seconds) END,
         updated_at = now()
   WHERE id = v_operation.id RETURNING * INTO v_operation;
  RETURN to_jsonb(v_operation) - 'claim_token';
END;
$function$;

ALTER FUNCTION public.transition_agent_effect_operation(uuid,text,text,text,text,jsonb,jsonb,integer,uuid,uuid)
  OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION
  public.transition_agent_effect_operation(uuid,text,text,text,text,jsonb,jsonb,integer,uuid,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.transition_agent_effect_operation(uuid,text,text,text,text,jsonb,jsonb,integer,uuid,uuid)
  TO service_role;
