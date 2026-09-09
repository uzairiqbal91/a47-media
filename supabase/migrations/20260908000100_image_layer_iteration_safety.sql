-- ENG-450: one unresolved paid layer job per source and audited human reconciliation.
-- Apply manually to staging project tizwxetsanhgrwuzldim after 20260907000200.

BEGIN;

ALTER TABLE public.image_layer_billing
  ADD COLUMN reconciled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN reconciled_at timestamptz,
  ADD COLUMN reconciliation_decision text CHECK (
    reconciliation_decision IS NULL OR reconciliation_decision IN (
      'provider_rejected', 'provider_accepted', 'inconclusive'
    )
  ),
  ADD COLUMN reconciliation_evidence text CHECK (
    reconciliation_evidence IS NULL OR char_length(reconciliation_evidence) <= 2000
  );

CREATE UNIQUE INDEX image_layer_decompositions_one_active_ai_image
  ON public.image_layer_decompositions(source_image_generation_id)
  WHERE source_kind = 'ai_image'
    AND source_image_generation_id IS NOT NULL
    AND status IN (
      'queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete'
    );

CREATE UNIQUE INDEX image_layer_decompositions_one_active_carousel_slide
  ON public.image_layer_decompositions(source_variant_id, source_slide_number)
  WHERE source_kind = 'carousel_slide'
    AND source_variant_id IS NOT NULL
    AND source_slide_number IS NOT NULL
    AND status IN (
      'queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete'
    );

DROP FUNCTION IF EXISTS public.queue_image_layer_decomposition(
  uuid, text, uuid, uuid, integer, uuid, text, text, text, text
);

CREATE FUNCTION public.queue_image_layer_decomposition(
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
) RETURNS TABLE (id uuid, status text, size text, created_at timestamptz, reused boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
  v_job_id uuid;
  v_reused boolean := false;
BEGIN
  IF p_request_key IS NULL OR char_length(trim(p_request_key)) < 8 OR char_length(p_request_key) > 200 THEN
    RAISE EXCEPTION 'Invalid layer request key';
  END IF;
  IF p_source_kind NOT IN ('ai_image', 'carousel_slide') THEN
    RAISE EXCEPTION 'Invalid layer source kind';
  END IF;
  IF p_size NOT IN ('auto', '1K', '1.5K', '2K') THEN RAISE EXCEPTION 'Invalid layer size'; END IF;
  IF p_source_image_url IS NULL OR char_length(trim(p_source_image_url)) = 0 THEN
    RAISE EXCEPTION 'Layer source image is required';
  END IF;
  IF p_prompt IS NOT NULL AND char_length(p_prompt) > 4000 THEN RAISE EXCEPTION 'Layer prompt is too long'; END IF;

  SELECT d.* INTO v_job
    FROM public.image_layer_decompositions AS d
   WHERE d.request_key = trim(p_request_key)
   FOR UPDATE;
  IF FOUND THEN
    IF v_job.publisher_id <> p_publisher_id
       OR v_job.source_kind <> p_source_kind
       OR v_job.source_image_generation_id IS DISTINCT FROM p_source_image_generation_id
       OR v_job.source_variant_id IS DISTINCT FROM p_source_variant_id
       OR v_job.source_slide_number IS DISTINCT FROM p_source_slide_number
       OR v_job.workspace_id IS DISTINCT FROM p_workspace_id THEN
      RAISE EXCEPTION 'Layer request key does not match this source';
    END IF;
    v_reused := true;
  ELSE
    SELECT d.* INTO v_job
      FROM public.image_layer_decompositions AS d
     WHERE d.source_kind = p_source_kind
       AND (
         (p_source_kind = 'ai_image'
           AND d.source_image_generation_id = p_source_image_generation_id)
         OR
         (p_source_kind = 'carousel_slide'
           AND d.source_variant_id = p_source_variant_id
           AND d.source_slide_number = p_source_slide_number)
       )
       AND d.status IN (
         'queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete'
       )
     FOR UPDATE;
    IF FOUND THEN
      IF v_job.publisher_id <> p_publisher_id
         OR v_job.workspace_id IS DISTINCT FROM p_workspace_id THEN
        RAISE EXCEPTION 'Active layer decomposition is not owned';
      END IF;
      v_reused := true;
    ELSE
      BEGIN
        INSERT INTO public.image_layer_decompositions (
          publisher_id, workspace_id, source_kind, source_image_generation_id,
          source_variant_id, source_slide_number, source_image_url, prompt, size,
          status, request_key
        ) VALUES (
          p_publisher_id, p_workspace_id, p_source_kind, p_source_image_generation_id,
          p_source_variant_id, p_source_slide_number, p_source_image_url,
          nullif(trim(p_prompt), ''), p_size, 'queued', trim(p_request_key)
        )
        RETURNING * INTO v_job;
      EXCEPTION WHEN unique_violation THEN
        SELECT d.* INTO v_job
          FROM public.image_layer_decompositions AS d
         WHERE d.request_key = trim(p_request_key)
            OR (
              d.source_kind = p_source_kind
              AND d.status IN (
                'queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete'
              )
              AND (
                (p_source_kind = 'ai_image'
                  AND d.source_image_generation_id = p_source_image_generation_id)
                OR
                (p_source_kind = 'carousel_slide'
                  AND d.source_variant_id = p_source_variant_id
                  AND d.source_slide_number = p_source_slide_number)
              )
            )
         ORDER BY (d.request_key = trim(p_request_key)) DESC
         LIMIT 1
         FOR UPDATE;
        IF NOT FOUND THEN RAISE; END IF;
        IF v_job.publisher_id <> p_publisher_id
           OR v_job.workspace_id IS DISTINCT FROM p_workspace_id THEN
          RAISE EXCEPTION 'Concurrent layer decomposition is not owned';
        END IF;
        v_reused := true;
      END;
    END IF;
  END IF;

  v_job_id := v_job.id;
  IF v_job.billing_id IS NULL THEN
    PERFORM public.reserve_image_layer_credits(v_job_id, p_publisher_id);
    SELECT d.* INTO v_job FROM public.image_layer_decompositions AS d WHERE d.id = v_job_id;
  END IF;

  id := v_job.id;
  status := v_job.status;
  size := v_job.size;
  created_at := v_job.created_at;
  reused := v_reused;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_image_layer_provider_outcome(
  p_decomposition_id uuid,
  p_reconciled_by uuid,
  p_decision text,
  p_evidence text,
  p_credits_charged integer,
  p_provider_item_count integer,
  p_provider_estimated_cost_usd numeric
) RETURNS TABLE (outcome text, balance integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
  v_billing public.image_layer_billing%ROWTYPE;
  v_release integer;
  v_release_transaction_id uuid := gen_random_uuid();
BEGIN
  IF p_decision NOT IN ('provider_rejected', 'provider_accepted', 'inconclusive') THEN
    RAISE EXCEPTION 'Invalid layer reconciliation decision';
  END IF;
  IF p_evidence IS NULL OR char_length(trim(p_evidence)) = 0 OR char_length(p_evidence) > 2000 THEN
    RAISE EXCEPTION 'Layer reconciliation evidence is required';
  END IF;
  IF p_reconciled_by IS NULL OR NOT public.is_staff(p_reconciled_by) THEN
    RAISE EXCEPTION 'Layer reconciliation requires a staff actor';
  END IF;

  SELECT d.* INTO v_job
    FROM public.image_layer_decompositions AS d
   WHERE d.id = p_decomposition_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition not found'; END IF;

  SELECT b.* INTO v_billing
    FROM public.image_layer_billing AS b
   WHERE b.decomposition_id = p_decomposition_id
   FOR UPDATE;
  IF NOT FOUND OR v_job.billing_id IS DISTINCT FROM v_billing.id THEN
    RAISE EXCEPTION 'Layer billing identity is inconsistent';
  END IF;

  SELECT c.balance INTO balance
    FROM public.credits AS c
   WHERE c.publisher_id = v_billing.publisher_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credits row not found for publisher'; END IF;

  IF v_billing.status IN ('charged', 'released') THEN
    IF v_billing.reconciliation_decision IS DISTINCT FROM p_decision THEN
      RAISE EXCEPTION 'Layer reconciliation decision does not match terminal state';
    END IF;
    outcome := v_billing.status;
    RETURN NEXT;
    RETURN;
  END IF;
  IF v_job.status <> 'provider_unknown' OR v_billing.status <> 'reconciliation_required' THEN
    RAISE EXCEPTION 'Layer decomposition does not require reconciliation';
  END IF;

  UPDATE public.image_layer_billing
     SET reconciled_by = p_reconciled_by,
         reconciled_at = now(),
         reconciliation_decision = p_decision,
         reconciliation_evidence = trim(p_evidence),
         updated_at = now()
   WHERE id = v_billing.id;

  IF p_decision = 'inconclusive' THEN
    outcome := 'reconciliation_required';
    RETURN NEXT;
    RETURN;
  END IF;

  IF p_decision = 'provider_rejected' THEN
    UPDATE public.credits AS c
       SET balance = c.balance + v_billing.reserved_credits,
           updated_at = now()
     WHERE c.publisher_id = v_billing.publisher_id
     RETURNING c.balance INTO balance;
    INSERT INTO public.credit_transactions (
      id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after
    ) VALUES (
      v_release_transaction_id, v_billing.publisher_id, 'reservation_release',
      v_billing.reserved_credits, 'Seedream layer reconciliation confirmed provider rejection',
      NULL, v_billing.id, balance
    );
    UPDATE public.image_layer_billing
       SET credits_charged = 0,
           provider_item_count = 0,
           provider_estimated_cost_usd = 0,
           provider_outcome = 'rejected',
           status = 'released',
           release_transaction_id = v_release_transaction_id,
           settled_at = now(),
           updated_at = now()
     WHERE id = v_billing.id;
    UPDATE public.image_layer_decompositions
       SET status = 'failed',
           error_code = 'provider_rejection_confirmed',
           error_message = 'BytePlus console confirmed the request was rejected or not billed.',
           claim_token = NULL,
           claimed_at = NULL,
           completed_at = now(),
           updated_at = now()
     WHERE id = p_decomposition_id;
    outcome := 'released';
    RETURN NEXT;
    RETURN;
  END IF;

  IF p_credits_charged IS NULL OR p_credits_charged < 1 OR p_credits_charged > 5 THEN
    RAISE EXCEPTION 'Confirmed provider acceptance requires a charge from 1 to 5 credits';
  END IF;
  IF p_provider_item_count IS NULL OR p_provider_item_count < 2 OR p_provider_item_count > 17 THEN
    RAISE EXCEPTION 'Confirmed provider acceptance requires an item count from 2 to 17';
  END IF;
  IF p_provider_estimated_cost_usd IS NULL OR p_provider_estimated_cost_usd < 0 THEN
    RAISE EXCEPTION 'Confirmed provider acceptance requires a non-negative provider cost';
  END IF;

  v_release := v_billing.reserved_credits - p_credits_charged;
  IF v_release > 0 THEN
    UPDATE public.credits AS c
       SET balance = c.balance + v_release,
           updated_at = now()
     WHERE c.publisher_id = v_billing.publisher_id
     RETURNING c.balance INTO balance;
    INSERT INTO public.credit_transactions (
      id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after
    ) VALUES (
      v_release_transaction_id, v_billing.publisher_id, 'reservation_release', v_release,
      'Unused Seedream layer reservation after provider reconciliation',
      NULL, v_billing.id, balance
    );
  END IF;

  UPDATE public.image_layer_billing
     SET credits_charged = p_credits_charged,
         provider_item_count = p_provider_item_count,
         provider_estimated_cost_usd = p_provider_estimated_cost_usd,
         provider_outcome = 'accepted',
         status = 'charged',
         release_transaction_id = CASE WHEN v_release > 0 THEN v_release_transaction_id ELSE NULL END,
         settled_at = now(),
         updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.image_layer_decompositions
     SET status = 'expired',
         error_code = 'provider_acceptance_confirmed_assets_unrecoverable',
         error_message = 'BytePlus confirmed generation, but the temporary assets could not be recovered.',
         claim_token = NULL,
         claimed_at = NULL,
         completed_at = now(),
         updated_at = now()
   WHERE id = p_decomposition_id;
  outcome := 'charged';
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_image_layer_decomposition(
  uuid, text, uuid, uuid, integer, uuid, text, text, text, text
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reconcile_image_layer_provider_outcome(
  uuid, uuid, text, text, integer, integer, numeric
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_image_layer_decomposition(
  uuid, text, uuid, uuid, integer, uuid, text, text, text, text
) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_image_layer_provider_outcome(
  uuid, uuid, text, text, integer, integer, numeric
) TO service_role;

COMMIT;
