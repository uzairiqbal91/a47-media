-- ENG-450 durable Seedream 5.0 Pro point/bbox edits.
-- Apply manually to staging project tizwxetsanhgrwuzldim first.

BEGIN;

CREATE TABLE public.seedream_image_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  workspace_id uuid REFERENCES public.client_workspaces(id) ON DELETE RESTRICT,
  source_kind text NOT NULL CHECK (source_kind IN ('ai_image', 'carousel_slide')),
  source_image_generation_id uuid REFERENCES public.ai_image_generations(id) ON DELETE RESTRICT,
  source_variant_id uuid REFERENCES public.content_render_variants(id) ON DELETE RESTRICT,
  source_slide_number integer CHECK (source_slide_number BETWEEN 1 AND 20),
  source_image_url text NOT NULL,
  instruction text NOT NULL CHECK (char_length(instruction) BETWEEN 3 AND 1000),
  selection jsonb NOT NULL,
  protected_areas jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_key uuid NOT NULL UNIQUE,
  model text NOT NULL DEFAULT 'dola-seedream-5-0-pro-260628',
  size text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'processing', 'provider_unknown', 'persisting', 'ready',
    'persistence_incomplete', 'failed', 'expired'
  )),
  origin_env text CHECK (origin_env IS NULL OR origin_env IN ('production', 'preview', 'development')),
  workflow_run_id text,
  claim_token uuid,
  claimed_at timestamptz,
  provider_submitted_at timestamptz,
  provider_response jsonb,
  provider_urls_expire_at timestamptz,
  result_image_generation_id uuid REFERENCES public.ai_image_generations(id) ON DELETE RESTRICT,
  result_variant_id uuid REFERENCES public.content_render_variants(id) ON DELETE RESTRICT,
  error_code text,
  error_message text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(selection) = 'object'),
  CHECK (jsonb_typeof(protected_areas) = 'array' AND jsonb_array_length(protected_areas) <= 5),
  CHECK (
    (source_kind = 'ai_image' AND source_image_generation_id IS NOT NULL
      AND source_variant_id IS NULL AND source_slide_number IS NULL AND workspace_id IS NULL)
    OR
    (source_kind = 'carousel_slide' AND source_image_generation_id IS NULL
      AND source_variant_id IS NOT NULL AND source_slide_number IS NOT NULL AND workspace_id IS NOT NULL)
  )
);

CREATE TABLE public.seedream_image_edit_billing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edit_id uuid NOT NULL UNIQUE REFERENCES public.seedream_image_edits(id) ON DELETE RESTRICT,
  publisher_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reserved_credits integer NOT NULL DEFAULT 1 CHECK (reserved_credits = 1),
  credits_charged integer CHECK (credits_charged IN (0, 1)),
  status text NOT NULL CHECK (status IN ('reserved', 'reconciliation_required', 'charged', 'released')),
  reservation_transaction_id uuid UNIQUE REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  release_transaction_id uuid UNIQUE REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  provider_outcome text CHECK (provider_outcome IS NULL OR provider_outcome IN ('accepted', 'rejected', 'unknown')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);

CREATE UNIQUE INDEX seedream_image_edits_one_active_ai_image
  ON public.seedream_image_edits(source_image_generation_id)
  WHERE source_kind = 'ai_image' AND status IN ('queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete');
CREATE UNIQUE INDEX seedream_image_edits_one_active_carousel_slide
  ON public.seedream_image_edits(source_variant_id, source_slide_number)
  WHERE source_kind = 'carousel_slide' AND status IN ('queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete');
CREATE INDEX seedream_image_edits_recovery
  ON public.seedream_image_edits(origin_env, status, created_at, id)
  WHERE status IN ('queued', 'persistence_incomplete');

ALTER TABLE public.seedream_image_edits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seedream_image_edit_billing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.seedream_image_edits, public.seedream_image_edit_billing FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.seedream_image_edits, public.seedream_image_edit_billing TO service_role;

CREATE FUNCTION public.queue_seedream_image_edit(
  p_publisher_id uuid, p_workspace_id uuid, p_source_kind text,
  p_source_image_generation_id uuid, p_source_variant_id uuid, p_source_slide_number integer,
  p_source_image_url text, p_instruction text, p_selection jsonb, p_protected_areas jsonb,
  p_size text, p_request_key uuid
) RETURNS TABLE (id uuid, status text, created_at timestamptz, reused boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_job public.seedream_image_edits%ROWTYPE;
  v_balance integer;
  v_billing_id uuid := gen_random_uuid();
  v_transaction_id uuid := gen_random_uuid();
BEGIN
  IF p_source_kind NOT IN ('ai_image', 'carousel_slide') THEN RAISE EXCEPTION 'Invalid edit source kind'; END IF;
  IF p_instruction IS NULL OR char_length(trim(p_instruction)) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Invalid edit instruction'; END IF;
  IF jsonb_typeof(p_selection) <> 'object' THEN RAISE EXCEPTION 'Invalid edit selection'; END IF;
  IF jsonb_typeof(p_protected_areas) <> 'array' OR jsonb_array_length(p_protected_areas) > 5 THEN RAISE EXCEPTION 'Invalid protected areas'; END IF;

  SELECT e.* INTO v_job FROM public.seedream_image_edits e WHERE e.request_key = p_request_key FOR UPDATE;
  IF FOUND THEN
    IF v_job.publisher_id <> p_publisher_id OR v_job.source_kind <> p_source_kind
       OR v_job.workspace_id IS DISTINCT FROM p_workspace_id
       OR v_job.source_image_generation_id IS DISTINCT FROM p_source_image_generation_id
       OR v_job.source_variant_id IS DISTINCT FROM p_source_variant_id
       OR v_job.source_slide_number IS DISTINCT FROM p_source_slide_number
       OR v_job.source_image_url <> p_source_image_url
       OR v_job.instruction <> trim(p_instruction)
       OR v_job.selection IS DISTINCT FROM p_selection
       OR v_job.protected_areas IS DISTINCT FROM p_protected_areas
       OR v_job.size <> p_size THEN
      RAISE EXCEPTION 'Edit request key does not match this request';
    END IF;
    id := v_job.id; status := v_job.status; created_at := v_job.created_at; reused := true; RETURN NEXT; RETURN;
  END IF;

  SELECT e.* INTO v_job FROM public.seedream_image_edits e
   WHERE e.source_kind = p_source_kind
     AND ((p_source_kind = 'ai_image' AND e.source_image_generation_id = p_source_image_generation_id)
       OR (p_source_kind = 'carousel_slide' AND e.source_variant_id = p_source_variant_id AND e.source_slide_number = p_source_slide_number))
     AND e.status IN ('queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete')
   FOR UPDATE;
  IF FOUND THEN
    IF v_job.publisher_id <> p_publisher_id OR v_job.workspace_id IS DISTINCT FROM p_workspace_id THEN RAISE EXCEPTION 'Active edit is not owned'; END IF;
    RAISE EXCEPTION 'An edit is already active for this source';
  END IF;

  SELECT c.balance INTO v_balance FROM public.credits c WHERE c.publisher_id = p_publisher_id FOR UPDATE;
  IF NOT FOUND OR v_balance < 1 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;
  UPDATE public.credits c SET balance = c.balance - 1, updated_at = now()
   WHERE c.publisher_id = p_publisher_id RETURNING c.balance INTO v_balance;

  INSERT INTO public.seedream_image_edits (
    publisher_id, workspace_id, source_kind, source_image_generation_id, source_variant_id,
    source_slide_number, source_image_url, instruction, selection, protected_areas, size, request_key
  ) VALUES (
    p_publisher_id, p_workspace_id, p_source_kind, p_source_image_generation_id, p_source_variant_id,
    p_source_slide_number, p_source_image_url, trim(p_instruction), p_selection, p_protected_areas, p_size, p_request_key
  ) RETURNING * INTO v_job;
  INSERT INTO public.credit_transactions (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, p_publisher_id, 'reservation', -1, 'Seedream targeted image edit reservation', NULL, v_billing_id, v_balance);
  INSERT INTO public.seedream_image_edit_billing (id, edit_id, publisher_id, status, reservation_transaction_id)
  VALUES (v_billing_id, v_job.id, p_publisher_id, 'reserved', v_transaction_id);
  id := v_job.id; status := v_job.status; created_at := v_job.created_at; reused := false; RETURN NEXT;
END;
$$;

CREATE FUNCTION public.claim_seedream_image_edit_by_id(
  p_edit_id uuid, p_workflow_run_id text, p_origin_env text, p_provider_concurrency_limit integer
) RETURNS TABLE (edit_id uuid, claim_token uuid, resume_persistence boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_job public.seedream_image_edits%ROWTYPE; v_token uuid := gen_random_uuid(); v_active integer;
BEGIN
  IF p_origin_env NOT IN ('production', 'preview', 'development') THEN RAISE EXCEPTION 'Invalid edit environment'; END IF;
  IF p_provider_concurrency_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'Invalid provider concurrency'; END IF;
  SELECT e.* INTO v_job FROM public.seedream_image_edits e JOIN public.seedream_image_edit_billing b ON b.edit_id = e.id AND b.status = 'reserved'
   WHERE e.id = p_edit_id FOR UPDATE OF e;
  IF NOT FOUND OR v_job.status NOT IN ('queued', 'persistence_incomplete') THEN RETURN; END IF;
  IF v_job.origin_env IS NOT NULL AND v_job.origin_env <> p_origin_env THEN RETURN; END IF;
  resume_persistence := v_job.status = 'persistence_incomplete';
  IF NOT resume_persistence THEN
    PERFORM pg_advisory_xact_lock(450, 2);
    SELECT (SELECT count(*) FROM public.seedream_image_edits WHERE status = 'processing' AND provider_response IS NULL)
      + (SELECT count(*) FROM public.image_layer_decompositions WHERE status = 'processing' AND provider_response IS NULL) INTO v_active;
    IF v_active >= p_provider_concurrency_limit THEN RETURN; END IF;
  END IF;
  UPDATE public.seedream_image_edits SET status = CASE WHEN resume_persistence THEN 'persisting' ELSE 'processing' END,
    origin_env = coalesce(origin_env, p_origin_env),
    workflow_run_id = p_workflow_run_id, claim_token = v_token, claimed_at = now(), updated_at = now()
   WHERE id = p_edit_id AND status = v_job.status;
  IF FOUND THEN edit_id := p_edit_id; claim_token := v_token; RETURN NEXT; END IF;
END;
$$;

CREATE FUNCTION public.settle_seedream_image_edit(p_edit_id uuid, p_claim_token uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.seedream_image_edit_billing SET credits_charged = 1, provider_outcome = 'accepted', status = 'charged', settled_at = now(), updated_at = now()
   WHERE edit_id = p_edit_id AND status = 'reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit billing is not settleable'; END IF;
  UPDATE public.seedream_image_edits SET status = 'ready', completed_at = now(), updated_at = now()
   WHERE id = p_edit_id AND claim_token = p_claim_token AND status = 'persisting';
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit claim was lost'; END IF;
END;
$$;

CREATE FUNCTION public.release_seedream_image_edit(p_edit_id uuid, p_claim_token uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_billing public.seedream_image_edit_billing%ROWTYPE; v_balance integer; v_transaction_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO v_billing FROM public.seedream_image_edit_billing WHERE edit_id = p_edit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit billing not found'; END IF;
  IF v_billing.status = 'released' THEN RETURN; END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Edit reservation is not releasable'; END IF;
  UPDATE public.credits SET balance = balance + 1, updated_at = now() WHERE publisher_id = v_billing.publisher_id RETURNING balance INTO v_balance;
  INSERT INTO public.credit_transactions (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, v_billing.publisher_id, 'reservation_release', 1, left('Seedream edit released: ' || p_reason, 500), NULL, v_billing.id, v_balance);
  UPDATE public.seedream_image_edit_billing SET credits_charged = 0, provider_outcome = 'rejected', status = 'released',
    release_transaction_id = v_transaction_id, settled_at = now(), updated_at = now() WHERE id = v_billing.id;
  UPDATE public.seedream_image_edits SET status = 'failed', error_code = 'provider_rejected', error_message = left(p_reason, 2000),
    completed_at = now(), updated_at = now() WHERE id = p_edit_id AND claim_token = p_claim_token AND status = 'processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit claim was lost'; END IF;
END;
$$;

CREATE FUNCTION public.mark_seedream_image_edit_unknown(p_edit_id uuid, p_claim_token uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.seedream_image_edits SET status = 'provider_unknown', updated_at = now()
   WHERE id = p_edit_id AND claim_token = p_claim_token AND status = 'processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit claim was lost'; END IF;
  UPDATE public.seedream_image_edit_billing SET status = 'reconciliation_required', provider_outcome = 'unknown', updated_at = now()
   WHERE edit_id = p_edit_id AND status = 'reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit billing is not reconcilable'; END IF;
END;
$$;

CREATE FUNCTION public.reconcile_stale_seedream_image_edits(p_origin_env text)
RETURNS TABLE (requeued integer, persistence_resumed integer, reconciliation_required integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_requeued integer := 0; v_persistence integer := 0; v_unknown integer := 0;
BEGIN
  IF p_origin_env NOT IN ('production', 'preview', 'development') THEN RAISE EXCEPTION 'Invalid edit environment'; END IF;
  UPDATE public.seedream_image_edits SET status = 'queued', claim_token = NULL, claimed_at = NULL, workflow_run_id = NULL, updated_at = now()
   WHERE status = 'processing' AND claimed_at < now() - interval '6 minutes'
     AND provider_submitted_at IS NULL AND provider_response IS NULL AND (origin_env IS NULL OR origin_env = p_origin_env);
  GET DIAGNOSTICS v_requeued = ROW_COUNT;
  UPDATE public.seedream_image_edits SET status = 'persistence_incomplete', claim_token = NULL, claimed_at = NULL, workflow_run_id = NULL, updated_at = now()
   WHERE status IN ('processing', 'persisting') AND claimed_at < now() - interval '6 minutes'
     AND provider_response IS NOT NULL AND (origin_env IS NULL OR origin_env = p_origin_env);
  GET DIAGNOSTICS v_persistence = ROW_COUNT;
  WITH unknown_jobs AS (
    UPDATE public.seedream_image_edits SET status = 'provider_unknown', updated_at = now()
     WHERE status = 'processing' AND claimed_at < now() - interval '6 minutes'
       AND provider_submitted_at IS NOT NULL AND provider_response IS NULL AND (origin_env IS NULL OR origin_env = p_origin_env)
     RETURNING id
  ) UPDATE public.seedream_image_edit_billing b SET status = 'reconciliation_required', provider_outcome = 'unknown', updated_at = now()
      FROM unknown_jobs u WHERE b.edit_id = u.id AND b.status = 'reserved';
  GET DIAGNOSTICS v_unknown = ROW_COUNT;
  requeued := v_requeued; persistence_resumed := v_persistence; reconciliation_required := v_unknown; RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_seedream_image_edit(uuid, uuid, text, uuid, uuid, integer, text, text, jsonb, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_seedream_image_edit_by_id(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_seedream_image_edit(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_seedream_image_edit(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_seedream_image_edit_unknown(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reconcile_stale_seedream_image_edits(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_seedream_image_edit(uuid, uuid, text, uuid, uuid, integer, text, text, jsonb, jsonb, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_seedream_image_edit_by_id(uuid, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_seedream_image_edit(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_seedream_image_edit(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_seedream_image_edit_unknown(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_stale_seedream_image_edits(text) TO service_role;

COMMIT;
