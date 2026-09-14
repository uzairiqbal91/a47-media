-- ENG-450 durable Seedream layer bundles.
-- Apply manually to staging project tizwxetsanhgrwuzldim first.

CREATE TABLE public.image_layer_decompositions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  workspace_id uuid REFERENCES public.client_workspaces(id) ON DELETE RESTRICT,
  source_kind text NOT NULL CHECK (source_kind IN ('ai_image', 'carousel_slide')),
  source_image_generation_id uuid REFERENCES public.ai_image_generations(id) ON DELETE RESTRICT,
  source_variant_id uuid REFERENCES public.content_render_variants(id) ON DELETE RESTRICT,
  source_slide_number integer CHECK (source_slide_number BETWEEN 1 AND 20),
  source_image_url text NOT NULL,
  prompt text CHECK (prompt IS NULL OR char_length(prompt) <= 4000),
  model text NOT NULL DEFAULT 'dola-seedream-5-0-pro-260628',
  size text NOT NULL DEFAULT 'auto' CHECK (size IN ('auto', '1K', '1.5K', '2K')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'processing', 'provider_unknown', 'persisting', 'ready',
    'persistence_incomplete', 'failed', 'expired'
  )),
  claim_token uuid,
  claimed_at timestamptz,
  provider_submitted_at timestamptz,
  provider_response jsonb,
  provider_urls_expire_at timestamptz,
  expected_asset_count integer CHECK (expected_asset_count BETWEEN 2 AND 17),
  usage jsonb,
  error_code text,
  error_message text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (source_kind = 'ai_image' AND source_image_generation_id IS NOT NULL
      AND source_variant_id IS NULL AND source_slide_number IS NULL AND workspace_id IS NULL)
    OR
    (source_kind = 'carousel_slide' AND source_image_generation_id IS NULL
      AND source_variant_id IS NOT NULL AND source_slide_number IS NOT NULL AND workspace_id IS NOT NULL)
  )
);

CREATE TABLE public.image_layer_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decomposition_id uuid NOT NULL REFERENCES public.image_layer_decompositions(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('base', 'layer')),
  storage_bucket text NOT NULL DEFAULT 'image-layer-assets' CHECK (storage_bucket = 'image-layer-assets'),
  storage_path text NOT NULL,
  z_index integer NOT NULL CHECK (z_index BETWEEN 0 AND 16),
  name text,
  description text,
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  output_format text NOT NULL CHECK (output_format IN ('png', 'jpeg')),
  bounding_box_absolute integer[],
  bounding_box_normalized integer[],
  checksum_sha256 text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (decomposition_id, z_index),
  UNIQUE (storage_bucket, storage_path),
  CHECK (
    (kind = 'base' AND z_index = 0
      AND bounding_box_absolute IS NULL AND bounding_box_normalized IS NULL)
    OR
    (kind = 'layer' AND z_index > 0
      AND cardinality(bounding_box_absolute) = 4
      AND cardinality(bounding_box_normalized) = 4)
  )
);

CREATE TABLE public.image_layer_billing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decomposition_id uuid NOT NULL UNIQUE REFERENCES public.image_layer_decompositions(id) ON DELETE RESTRICT,
  publisher_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reserved_credits integer NOT NULL DEFAULT 5 CHECK (reserved_credits = 5),
  credits_charged integer CHECK (credits_charged BETWEEN 0 AND 5),
  provider_item_count integer CHECK (provider_item_count BETWEEN 0 AND 17),
  provider_estimated_cost_usd numeric(10,4) CHECK (provider_estimated_cost_usd >= 0),
  status text NOT NULL CHECK (status IN ('reserved', 'reconciliation_required', 'charged', 'released')),
  reservation_transaction_id uuid UNIQUE REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  release_transaction_id uuid UNIQUE REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  provider_outcome text CHECK (provider_outcome IS NULL OR provider_outcome IN ('accepted', 'rejected', 'unknown')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);

ALTER TABLE public.image_layer_decompositions
  ADD COLUMN billing_id uuid UNIQUE REFERENCES public.image_layer_billing(id) ON DELETE RESTRICT;

CREATE INDEX image_layer_decompositions_queue
  ON public.image_layer_decompositions(status, created_at, id)
  WHERE status IN ('queued', 'processing', 'persisting', 'persistence_incomplete');
CREATE INDEX image_layer_decompositions_owner
  ON public.image_layer_decompositions(publisher_id, created_at DESC);
CREATE INDEX image_layer_assets_bundle
  ON public.image_layer_assets(decomposition_id, z_index);

ALTER TABLE public.image_layer_decompositions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_layer_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_layer_billing ENABLE ROW LEVEL SECURITY;

-- These tables are API-only. In particular, provider_response can contain 24-hour
-- BytePlus URLs and must never be exposed through PostgREST column selection.
REVOKE ALL ON public.image_layer_decompositions, public.image_layer_assets, public.image_layer_billing
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.image_layer_decompositions, public.image_layer_assets, public.image_layer_billing TO service_role;

CREATE POLICY image_layer_decompositions_owner_or_workspace_staff_select
  ON public.image_layer_decompositions FOR SELECT TO authenticated
  USING (
    publisher_id = (SELECT auth.uid())
    OR public.is_staff((SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.client_workspaces w
      WHERE w.id = workspace_id AND w.created_by = (SELECT auth.uid())
    )
  );

CREATE POLICY image_layer_assets_owner_or_workspace_staff_select
  ON public.image_layer_assets FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.image_layer_decompositions d
    WHERE d.id = decomposition_id AND (
      d.publisher_id = (SELECT auth.uid())
      OR public.is_staff((SELECT auth.uid()))
      OR EXISTS (
        SELECT 1 FROM public.client_workspaces w
        WHERE w.id = d.workspace_id AND w.created_by = (SELECT auth.uid())
      )
    )
  ));

CREATE OR REPLACE FUNCTION public.reserve_image_layer_credits(
  p_decomposition_id uuid,
  p_publisher_id uuid
) RETURNS TABLE (billing_id uuid, outcome text, balance integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
  v_billing public.image_layer_billing%ROWTYPE;
  v_balance integer;
  v_billing_id uuid := gen_random_uuid();
  v_transaction_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO v_job FROM public.image_layer_decompositions
   WHERE id = p_decomposition_id FOR UPDATE;
  IF NOT FOUND OR v_job.publisher_id <> p_publisher_id THEN
    RAISE EXCEPTION 'Layer decomposition not found or not owned';
  END IF;

  IF v_job.billing_id IS NOT NULL THEN
    SELECT * INTO v_billing FROM public.image_layer_billing WHERE id = v_job.billing_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Layer billing identity is inconsistent'; END IF;
    SELECT c.balance INTO v_balance FROM public.credits c WHERE c.publisher_id = p_publisher_id;
    billing_id := v_billing.id; outcome := v_billing.status; balance := v_balance;
    RETURN NEXT; RETURN;
  END IF;

  IF v_job.status <> 'queued' THEN RAISE EXCEPTION 'Layer decomposition is not reservable'; END IF;
  SELECT c.balance INTO v_balance FROM public.credits c
   WHERE c.publisher_id = p_publisher_id FOR UPDATE;
  IF NOT FOUND OR v_balance < 5 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  UPDATE public.credits c SET balance = c.balance - 5, updated_at = now()
   WHERE publisher_id = p_publisher_id RETURNING c.balance INTO v_balance;
  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, p_publisher_id, 'reservation', -5,
    'Temporary Seedream layer decomposition reservation', NULL, v_billing_id, v_balance);
  INSERT INTO public.image_layer_billing
    (id, decomposition_id, publisher_id, status, reservation_transaction_id)
  VALUES (v_billing_id, p_decomposition_id, p_publisher_id, 'reserved', v_transaction_id);
  UPDATE public.image_layer_decompositions SET billing_id = v_billing_id, updated_at = now()
   WHERE id = p_decomposition_id;

  billing_id := v_billing_id; outcome := 'reserved'; balance := v_balance;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_image_layer_decomposition()
RETURNS TABLE (decomposition_id uuid, claim_token uuid, resume_persistence boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid; v_previous_status text; v_token uuid := gen_random_uuid();
BEGIN
  SELECT d.id, d.status INTO v_id, v_previous_status
    FROM public.image_layer_decompositions d
    JOIN public.image_layer_billing b ON b.id = d.billing_id AND b.status = 'reserved'
   WHERE d.status IN ('queued', 'persistence_incomplete')
   ORDER BY d.created_at, d.id
   FOR UPDATE OF d SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  UPDATE public.image_layer_decompositions
     SET status = 'processing', claim_token = v_token, claimed_at = now(), updated_at = now()
   WHERE id = v_id;
  decomposition_id := v_id;
  claim_token := v_token;
  resume_persistence := v_previous_status = 'persistence_incomplete';
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_image_layer_credits(
  p_decomposition_id uuid,
  p_claim_token uuid,
  p_credits_charged integer,
  p_provider_item_count integer,
  p_provider_estimated_cost_usd numeric
) RETURNS TABLE (outcome text, balance integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_billing public.image_layer_billing%ROWTYPE;
  v_balance integer;
  v_release integer;
  v_transaction_id uuid := gen_random_uuid();
BEGIN
  IF p_credits_charged < 1 OR p_credits_charged > 5 THEN RAISE EXCEPTION 'Invalid layer charge'; END IF;
  IF p_provider_item_count < 2 OR p_provider_item_count > 17 THEN RAISE EXCEPTION 'Invalid provider item count'; END IF;
  IF p_provider_estimated_cost_usd < 0 THEN RAISE EXCEPTION 'Invalid provider cost'; END IF;

  SELECT * INTO v_billing FROM public.image_layer_billing
   WHERE decomposition_id = p_decomposition_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer billing not found'; END IF;
  SELECT c.balance INTO v_balance FROM public.credits c
   WHERE c.publisher_id = v_billing.publisher_id FOR UPDATE;
  IF v_billing.status = 'charged' THEN
    outcome := 'charged'; balance := v_balance; RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Layer billing is not settleable'; END IF;

  v_release := v_billing.reserved_credits - p_credits_charged;
  IF v_release > 0 THEN
    UPDATE public.credits c SET balance = c.balance + v_release, updated_at = now()
     WHERE publisher_id = v_billing.publisher_id RETURNING c.balance INTO v_balance;
    INSERT INTO public.credit_transactions
      (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
    VALUES (v_transaction_id, v_billing.publisher_id, 'reservation_release', v_release,
      'Unused Seedream layer decomposition reservation', NULL, v_billing.id, v_balance);
  END IF;

  UPDATE public.image_layer_billing SET
    credits_charged = p_credits_charged,
    provider_item_count = p_provider_item_count,
    provider_estimated_cost_usd = p_provider_estimated_cost_usd,
    provider_outcome = 'accepted', status = 'charged',
    release_transaction_id = CASE WHEN v_release > 0 THEN v_transaction_id ELSE NULL END,
    settled_at = now(), updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.image_layer_decompositions SET
    status = 'ready', completed_at = now(), updated_at = now()
   WHERE id = p_decomposition_id AND claim_token = p_claim_token AND status IN ('processing', 'persisting');
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition claim was lost'; END IF;
  outcome := 'charged'; balance := v_balance; RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_image_layer_reservation(
  p_decomposition_id uuid,
  p_claim_token uuid,
  p_reason text
) RETURNS TABLE (outcome text, balance integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_billing public.image_layer_billing%ROWTYPE;
  v_balance integer;
  v_transaction_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO v_billing FROM public.image_layer_billing
   WHERE decomposition_id = p_decomposition_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer billing not found'; END IF;
  SELECT c.balance INTO v_balance FROM public.credits c
   WHERE c.publisher_id = v_billing.publisher_id FOR UPDATE;
  IF v_billing.status = 'released' THEN
    outcome := 'released'; balance := v_balance; RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Layer reservation is not releasable'; END IF;

  UPDATE public.credits c SET balance = c.balance + v_billing.reserved_credits, updated_at = now()
   WHERE publisher_id = v_billing.publisher_id RETURNING c.balance INTO v_balance;
  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, v_billing.publisher_id, 'reservation_release', v_billing.reserved_credits,
    left('Seedream layer reservation released: ' || p_reason, 500), NULL, v_billing.id, v_balance);
  UPDATE public.image_layer_billing SET
    credits_charged = 0, provider_item_count = 0, provider_estimated_cost_usd = 0,
    provider_outcome = 'rejected', status = 'released',
    release_transaction_id = v_transaction_id, settled_at = now(), updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.image_layer_decompositions SET
    status = 'failed', error_code = 'provider_rejected', error_message = left(p_reason, 2000),
    completed_at = now(), updated_at = now()
   WHERE id = p_decomposition_id AND claim_token = p_claim_token AND status = 'processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition claim was lost'; END IF;
  outcome := 'released'; balance := v_balance; RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_image_layer_provider_unknown(
  p_decomposition_id uuid,
  p_claim_token uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.image_layer_decompositions
     SET status = 'provider_unknown', updated_at = now()
   WHERE id = p_decomposition_id AND claim_token = p_claim_token AND status = 'processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition claim was lost'; END IF;
  UPDATE public.image_layer_billing
     SET status = 'reconciliation_required', provider_outcome = 'unknown', updated_at = now()
   WHERE decomposition_id = p_decomposition_id AND status = 'reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer billing is not reservable for reconciliation'; END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_image_layer_credits(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_image_layer_decomposition() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_image_layer_credits(uuid, uuid, integer, integer, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_image_layer_reservation(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_image_layer_provider_unknown(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_image_layer_credits(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_image_layer_decomposition() TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_image_layer_credits(uuid, uuid, integer, integer, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_image_layer_reservation(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_image_layer_provider_unknown(uuid, uuid) TO service_role;
