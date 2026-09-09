-- ENG-450 follow-up: atomic queueing, request idempotency, and stale-claim recovery.
-- Apply manually to staging project tizwxetsanhgrwuzldim after 20260907000100.

ALTER TABLE public.image_layer_decompositions
  ADD COLUMN request_key text;

CREATE UNIQUE INDEX image_layer_decompositions_request_key
  ON public.image_layer_decompositions(request_key)
  WHERE request_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.queue_image_layer_decomposition(
  p_publisher_id uuid,
  p_source_kind text,
  p_source_image_generation_id uuid,
  p_source_variant_id uuid,
  p_source_slide_number integer,
  p_workspace_id uuid,
  p_source_image_url text,
  p_prompt text,
  p_size text,
  p_request_key text
) RETURNS TABLE (id uuid, status text, size text, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
  v_job_id uuid;
BEGIN
  IF p_request_key IS NULL OR char_length(trim(p_request_key)) < 8 OR char_length(p_request_key) > 200 THEN
    RAISE EXCEPTION 'Invalid layer request key';
  END IF;
  IF p_size NOT IN ('auto', '1K', '1.5K', '2K') THEN RAISE EXCEPTION 'Invalid layer size'; END IF;
  IF p_source_image_url IS NULL OR char_length(trim(p_source_image_url)) = 0 THEN
    RAISE EXCEPTION 'Layer source image is required';
  END IF;
  IF p_prompt IS NOT NULL AND char_length(p_prompt) > 4000 THEN RAISE EXCEPTION 'Layer prompt is too long'; END IF;

  INSERT INTO public.image_layer_decompositions (
    publisher_id, workspace_id, source_kind, source_image_generation_id,
    source_variant_id, source_slide_number, source_image_url, prompt, size,
    status, request_key
  ) VALUES (
    p_publisher_id, p_workspace_id, p_source_kind, p_source_image_generation_id,
    p_source_variant_id, p_source_slide_number, p_source_image_url, nullif(trim(p_prompt), ''), p_size,
    'queued', p_request_key
  )
  ON CONFLICT (request_key) WHERE request_key IS NOT NULL
  DO UPDATE SET request_key = EXCLUDED.request_key
  RETURNING * INTO v_job;

  v_job_id := v_job.id;
  IF v_job.publisher_id <> p_publisher_id THEN RAISE EXCEPTION 'Layer request key is not owned'; END IF;
  IF v_job.billing_id IS NULL THEN
    PERFORM public.reserve_image_layer_credits(v_job_id, p_publisher_id);
    SELECT d.* INTO v_job FROM public.image_layer_decompositions d WHERE d.id = v_job_id;
  END IF;

  id := v_job.id;
  status := v_job.status;
  size := v_job.size;
  created_at := v_job.created_at;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_stale_image_layer_decompositions()
RETURNS TABLE (requeued integer, persistence_resumed integer, reconciliation_required integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_requeued integer := 0;
  v_persistence integer := 0;
  v_unknown integer := 0;
BEGIN
  UPDATE public.image_layer_decompositions
     SET status = 'queued', claim_token = NULL, claimed_at = NULL, updated_at = now()
   WHERE status = 'processing'
     AND claimed_at < now() - interval '6 minutes'
     AND provider_submitted_at IS NULL
     AND provider_response IS NULL;
  GET DIAGNOSTICS v_requeued = ROW_COUNT;

  UPDATE public.image_layer_decompositions
     SET status = 'persistence_incomplete', updated_at = now()
   WHERE status IN ('processing', 'persisting')
     AND claimed_at < now() - interval '6 minutes'
     AND provider_response IS NOT NULL;
  GET DIAGNOSTICS v_persistence = ROW_COUNT;

  WITH unknown_jobs AS (
    UPDATE public.image_layer_decompositions
       SET status = 'provider_unknown', updated_at = now()
     WHERE status = 'processing'
       AND claimed_at < now() - interval '6 minutes'
       AND provider_submitted_at IS NOT NULL
       AND provider_response IS NULL
     RETURNING id
  )
  UPDATE public.image_layer_billing b
     SET status = 'reconciliation_required', provider_outcome = 'unknown', updated_at = now()
    FROM unknown_jobs u
   WHERE b.decomposition_id = u.id AND b.status = 'reserved';
  GET DIAGNOSTICS v_unknown = ROW_COUNT;

  requeued := v_requeued;
  persistence_resumed := v_persistence;
  reconciliation_required := v_unknown;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_image_layer_decomposition(uuid, text, uuid, uuid, integer, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reconcile_stale_image_layer_decompositions()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_image_layer_decomposition(uuid, text, uuid, uuid, integer, uuid, text, text, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_stale_image_layer_decompositions()
  TO service_role;
