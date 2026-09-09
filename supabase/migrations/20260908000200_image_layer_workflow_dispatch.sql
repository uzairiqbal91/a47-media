-- ENG-450: immediate Workflow DevKit dispatch with exact-job claiming and cron recovery.
-- Apply manually to staging project tizwxetsanhgrwuzldim after 20260908000100.

BEGIN;

ALTER TABLE public.image_layer_decompositions
  ADD COLUMN origin_env text CHECK (
    origin_env IS NULL OR origin_env IN ('production', 'preview', 'development')
  ),
  ADD COLUMN workflow_run_id text,
  ADD COLUMN workflow_started_at timestamptz,
  ADD COLUMN workflow_dispatch_attempted_at timestamptz,
  ADD COLUMN workflow_dispatch_attempts integer NOT NULL DEFAULT 0 CHECK (
    workflow_dispatch_attempts >= 0
  );

CREATE UNIQUE INDEX image_layer_decompositions_workflow_run
  ON public.image_layer_decompositions(workflow_run_id)
  WHERE workflow_run_id IS NOT NULL;

CREATE INDEX image_layer_decompositions_workflow_recovery
  ON public.image_layer_decompositions(origin_env, status, created_at, id)
  WHERE workflow_run_id IS NULL
    AND status IN ('queued', 'persistence_incomplete');

CREATE OR REPLACE FUNCTION public.prepare_image_layer_workflow_dispatch(
  p_decomposition_id uuid,
  p_origin_env text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
BEGIN
  IF p_origin_env NOT IN ('production', 'preview', 'development') THEN
    RAISE EXCEPTION 'Invalid layer workflow environment';
  END IF;

  SELECT d.* INTO v_job
    FROM public.image_layer_decompositions AS d
   WHERE d.id = p_decomposition_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition not found'; END IF;
  IF v_job.status NOT IN ('queued', 'persistence_incomplete') THEN RETURN false; END IF;
  IF v_job.origin_env IS NOT NULL AND v_job.origin_env <> p_origin_env THEN RETURN false; END IF;
  IF v_job.workflow_run_id IS NOT NULL THEN RETURN false; END IF;
  IF v_job.workflow_dispatch_attempted_at IS NOT NULL
     AND v_job.workflow_dispatch_attempted_at > now() - interval '30 seconds' THEN
    RETURN false;
  END IF;

  UPDATE public.image_layer_decompositions
     SET origin_env = coalesce(origin_env, p_origin_env),
         workflow_dispatch_attempted_at = now(),
         workflow_dispatch_attempts = CASE
           WHEN workflow_dispatch_attempts < 2147483647 THEN workflow_dispatch_attempts + 1
           ELSE workflow_dispatch_attempts
         END,
         updated_at = now()
   WHERE id = p_decomposition_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.bind_image_layer_workflow_run(
  p_decomposition_id uuid,
  p_workflow_run_id text,
  p_origin_env text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
BEGIN
  IF p_origin_env NOT IN ('production', 'preview', 'development') THEN
    RAISE EXCEPTION 'Invalid layer workflow environment';
  END IF;
  IF p_workflow_run_id IS NULL OR char_length(trim(p_workflow_run_id)) = 0
     OR char_length(p_workflow_run_id) > 500 THEN
    RAISE EXCEPTION 'Invalid layer workflow run';
  END IF;

  SELECT d.* INTO v_job
    FROM public.image_layer_decompositions AS d
   WHERE d.id = p_decomposition_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition not found'; END IF;
  IF v_job.origin_env IS NOT NULL AND v_job.origin_env <> p_origin_env THEN RETURN false; END IF;

  IF v_job.workflow_run_id = trim(p_workflow_run_id) THEN
    UPDATE public.image_layer_decompositions
       SET workflow_started_at = coalesce(workflow_started_at, now()), updated_at = now()
     WHERE id = p_decomposition_id;
    RETURN true;
  END IF;
  IF v_job.workflow_run_id IS NOT NULL THEN RETURN false; END IF;
  IF v_job.status NOT IN ('queued', 'persistence_incomplete') THEN RETURN false; END IF;

  UPDATE public.image_layer_decompositions
     SET origin_env = coalesce(origin_env, p_origin_env),
         workflow_run_id = trim(p_workflow_run_id),
         workflow_started_at = now(),
         updated_at = now()
   WHERE id = p_decomposition_id
     AND workflow_run_id IS NULL;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_image_layer_decomposition_by_id(
  p_decomposition_id uuid,
  p_workflow_run_id text,
  p_origin_env text,
  p_provider_concurrency_limit integer
) RETURNS TABLE (decomposition_id uuid, claim_token uuid, resume_persistence boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
  v_token uuid := gen_random_uuid();
  v_active_provider_calls integer;
BEGIN
  IF p_origin_env NOT IN ('production', 'preview', 'development') THEN
    RAISE EXCEPTION 'Invalid layer workflow environment';
  END IF;
  IF p_provider_concurrency_limit < 1 OR p_provider_concurrency_limit > 10 THEN
    RAISE EXCEPTION 'Invalid Seedream provider concurrency limit';
  END IF;

  SELECT d.* INTO v_job
    FROM public.image_layer_decompositions AS d
    JOIN public.image_layer_billing AS b
      ON b.id = d.billing_id AND b.status = 'reserved'
   WHERE d.id = p_decomposition_id
   FOR UPDATE OF d;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_job.workflow_run_id IS DISTINCT FROM trim(p_workflow_run_id)
     OR v_job.origin_env IS DISTINCT FROM p_origin_env THEN
    RETURN;
  END IF;
  IF v_job.status NOT IN ('queued', 'persistence_incomplete') THEN RETURN; END IF;

  resume_persistence := v_job.status = 'persistence_incomplete';
  IF NOT resume_persistence THEN
    PERFORM pg_advisory_xact_lock(450, 1);
    SELECT count(*) INTO v_active_provider_calls
      FROM public.image_layer_decompositions AS d
     WHERE d.status = 'processing'
       AND d.provider_response IS NULL;
    IF v_active_provider_calls >= p_provider_concurrency_limit THEN RETURN; END IF;
  END IF;

  UPDATE public.image_layer_decompositions
     SET status = 'processing',
         claim_token = v_token,
         claimed_at = now(),
         updated_at = now()
   WHERE id = p_decomposition_id
     AND workflow_run_id = trim(p_workflow_run_id)
     AND origin_env = p_origin_env
     AND status = v_job.status;
  IF NOT FOUND THEN RETURN; END IF;

  decomposition_id := p_decomposition_id;
  claim_token := v_token;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_image_layer_workflow_binding(
  p_decomposition_id uuid,
  p_workflow_run_id text,
  p_origin_env text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_origin_env NOT IN ('production', 'preview', 'development') THEN
    RAISE EXCEPTION 'Invalid layer workflow environment';
  END IF;
  UPDATE public.image_layer_decompositions
     SET workflow_run_id = NULL,
         workflow_started_at = NULL,
         claim_token = NULL,
         claimed_at = NULL,
         workflow_dispatch_attempted_at = NULL,
         updated_at = now()
   WHERE id = p_decomposition_id
     AND workflow_run_id = trim(p_workflow_run_id)
     AND origin_env = p_origin_env
     AND status IN ('queued', 'persistence_incomplete');
  RETURN FOUND;
END;
$$;

DROP FUNCTION public.reconcile_stale_image_layer_decompositions();

CREATE FUNCTION public.reconcile_stale_image_layer_decompositions(
  p_origin_env text
) RETURNS TABLE (requeued integer, persistence_resumed integer, reconciliation_required integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_requeued integer := 0;
  v_persistence integer := 0;
  v_unknown integer := 0;
BEGIN
  IF p_origin_env NOT IN ('production', 'preview', 'development') THEN
    RAISE EXCEPTION 'Invalid layer workflow environment';
  END IF;

  -- A workflow can bind its run ID before its first processing step begins. If that run
  -- disappears, release only work that never reached the provider so cron can replace it safely.
  UPDATE public.image_layer_decompositions
     SET workflow_run_id = NULL,
         workflow_started_at = NULL,
         workflow_dispatch_attempted_at = NULL,
         updated_at = now()
   WHERE status IN ('queued', 'persistence_incomplete')
     AND workflow_run_id IS NOT NULL
     AND workflow_started_at < now() - interval '6 minutes'
     AND (
       (status = 'queued' AND provider_submitted_at IS NULL AND provider_response IS NULL)
       OR (status = 'persistence_incomplete' AND provider_response IS NOT NULL)
     )
     AND (origin_env IS NULL OR origin_env = p_origin_env);

  UPDATE public.image_layer_decompositions
     SET status = 'queued',
         claim_token = NULL,
         claimed_at = NULL,
         workflow_run_id = NULL,
         workflow_started_at = NULL,
         workflow_dispatch_attempted_at = NULL,
         updated_at = now()
   WHERE status = 'processing'
     AND claimed_at < now() - interval '6 minutes'
     AND provider_submitted_at IS NULL
     AND provider_response IS NULL
     AND (origin_env IS NULL OR origin_env = p_origin_env);
  GET DIAGNOSTICS v_requeued = ROW_COUNT;

  UPDATE public.image_layer_decompositions
     SET status = 'persistence_incomplete',
         claim_token = NULL,
         claimed_at = NULL,
         workflow_run_id = NULL,
         workflow_started_at = NULL,
         workflow_dispatch_attempted_at = NULL,
         updated_at = now()
   WHERE status IN ('processing', 'persisting')
     AND claimed_at < now() - interval '6 minutes'
     AND provider_response IS NOT NULL
     AND (origin_env IS NULL OR origin_env = p_origin_env);
  GET DIAGNOSTICS v_persistence = ROW_COUNT;

  WITH unknown_jobs AS (
    UPDATE public.image_layer_decompositions
       SET status = 'provider_unknown', updated_at = now()
     WHERE status = 'processing'
       AND claimed_at < now() - interval '6 minutes'
       AND provider_submitted_at IS NOT NULL
       AND provider_response IS NULL
       AND (origin_env IS NULL OR origin_env = p_origin_env)
     RETURNING id
  )
  UPDATE public.image_layer_billing AS b
     SET status = 'reconciliation_required', provider_outcome = 'unknown', updated_at = now()
    FROM unknown_jobs AS u
   WHERE b.decomposition_id = u.id AND b.status = 'reserved';
  GET DIAGNOSTICS v_unknown = ROW_COUNT;

  requeued := v_requeued;
  persistence_resumed := v_persistence;
  reconciliation_required := v_unknown;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_image_layer_workflow_dispatch(uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bind_image_layer_workflow_run(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_image_layer_decomposition_by_id(uuid, text, text, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_image_layer_workflow_binding(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reconcile_stale_image_layer_decompositions(text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.prepare_image_layer_workflow_dispatch(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bind_image_layer_workflow_run(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_image_layer_decomposition_by_id(uuid, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_image_layer_workflow_binding(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_stale_image_layer_decompositions(text) TO service_role;

COMMIT;
