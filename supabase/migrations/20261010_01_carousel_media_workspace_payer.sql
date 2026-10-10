-- ENG-1152 — carousel Seedream edits and layer splits bill the workspace's client account.
--
-- Until now the edit / layer-split queue RPCs used ONE account as both the owner of the generation
-- row (`seedream_image_edits.publisher_id`, `image_layer_decompositions.publisher_id`: who can see
-- the files) and the payer. In a Mission Control workspace with a client account picked
-- (ENG-1144, `client_workspaces.billing_publisher_id`), that billed the acting staff member.
--
-- The payer is now separate and lives where every money path already reads it: the generation's
-- own billing row (`seedream_image_edit_billing.publisher_id`, `image_layer_billing.publisher_id`).
-- Settle, release, provider-unknown and staff reconciliation all move usage on
-- `v_billing.publisher_id` with the same `se:` / `il:` charge ref, so a refund returns to the
-- account (and bucket) that was charged. The generation row's owner is untouched.
--
-- Additive and backward compatible:
--   * each queue RPC gains `p_billing_publisher_id uuid DEFAULT NULL`; NULL = the owner pays, exactly
--     as before. The old signatures are dropped in the same transaction so a call with the old named
--     arguments (the currently deployed code) resolves to the new function with no overload ambiguity.
--   * no table changes; no existing row is rewritten.
--   * a payer other than the owner must be the workspace's picked billing account (or a personal
--     workspace's own creator): the RPC refuses to charge any other account.

BEGIN;

-- ── Seedream targeted edit (22 cents) ────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.queue_seedream_image_edit(
  uuid, uuid, text, uuid, uuid, integer, text, text, jsonb, jsonb, text, uuid
);

CREATE FUNCTION public.queue_seedream_image_edit(
  p_publisher_id uuid,
  p_workspace_id uuid,
  p_source_kind text,
  p_source_image_generation_id uuid,
  p_source_variant_id uuid,
  p_source_slide_number integer,
  p_source_image_url text,
  p_instruction text,
  p_selection jsonb,
  p_protected_areas jsonb,
  p_size text,
  p_request_key uuid,
  p_billing_publisher_id uuid DEFAULT NULL
) RETURNS TABLE(id uuid, status text, created_at timestamp with time zone, reused boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_job public.seedream_image_edits%ROWTYPE;
  v_balance integer;
  v_billing_id uuid := gen_random_uuid();
  v_transaction_id uuid := gen_random_uuid();
  v_reserve constant integer := 22;
  -- ENG-1152: who pays. The edit row stays owned by p_publisher_id.
  v_payer uuid := coalesce(p_billing_publisher_id, p_publisher_id);
BEGIN
  IF p_source_kind NOT IN ('ai_image', 'carousel_slide') THEN RAISE EXCEPTION 'Invalid edit source kind'; END IF;
  IF p_instruction IS NULL OR char_length(trim(p_instruction)) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Invalid edit instruction'; END IF;
  IF jsonb_typeof(p_selection) <> 'object' THEN RAISE EXCEPTION 'Invalid edit selection'; END IF;
  IF jsonb_typeof(p_protected_areas) <> 'array' OR jsonb_array_length(p_protected_areas) > 5 THEN RAISE EXCEPTION 'Invalid protected areas'; END IF;

  -- A replay of the same request returns the job it already made (and charged once); the payer
  -- of that first charge is kept.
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

  IF v_payer <> p_publisher_id AND NOT EXISTS (
    SELECT 1 FROM public.client_workspaces w
     WHERE w.id = p_workspace_id
       AND (w.billing_publisher_id = v_payer OR (w.is_personal IS TRUE AND w.created_by = v_payer))
  ) THEN
    RAISE EXCEPTION 'Edit payer is not this workspace''s billing account';
  END IF;

  v_balance := public.usage_take(v_payer, v_reserve, 'se:' || v_billing_id::text);
  IF v_balance = -2 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  INSERT INTO public.seedream_image_edits (
    publisher_id, workspace_id, source_kind, source_image_generation_id, source_variant_id,
    source_slide_number, source_image_url, instruction, selection, protected_areas, size, request_key
  ) VALUES (
    p_publisher_id, p_workspace_id, p_source_kind, p_source_image_generation_id, p_source_variant_id,
    p_source_slide_number, p_source_image_url, trim(p_instruction), p_selection, p_protected_areas, p_size, p_request_key
  ) RETURNING * INTO v_job;
  INSERT INTO public.credit_transactions (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, v_payer, 'reservation', -v_reserve, 'Seedream targeted image edit reservation', NULL, v_billing_id, v_balance);
  INSERT INTO public.seedream_image_edit_billing (id, edit_id, publisher_id, status, reserved_credits, reservation_transaction_id)
  VALUES (v_billing_id, v_job.id, v_payer, 'reserved', v_reserve, v_transaction_id);
  id := v_job.id; status := v_job.status; created_at := v_job.created_at; reused := false; RETURN NEXT;
END;
$function$;

-- ── Seedream layer split (reserve 55 cents) ──────────────────────────────────────────
DROP FUNCTION IF EXISTS public.reserve_image_layer_credits(uuid, uuid);

CREATE FUNCTION public.reserve_image_layer_credits(
  p_decomposition_id uuid,
  p_publisher_id uuid,
  p_billing_publisher_id uuid DEFAULT NULL
) RETURNS TABLE(billing_id uuid, outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
  v_billing public.image_layer_billing%ROWTYPE;
  v_balance integer;
  v_billing_id uuid := gen_random_uuid();
  v_transaction_id uuid := gen_random_uuid();
  v_reserve constant integer := 55;
  -- ENG-1152: who pays. The decomposition row stays owned by p_publisher_id.
  v_payer uuid := coalesce(p_billing_publisher_id, p_publisher_id);
BEGIN
  SELECT * INTO v_job FROM public.image_layer_decompositions
   WHERE id = p_decomposition_id FOR UPDATE;
  IF NOT FOUND OR v_job.publisher_id <> p_publisher_id THEN
    RAISE EXCEPTION 'Layer decomposition not found or not owned';
  END IF;

  -- Already reserved (a replay): never a second hold; report the account that was charged.
  IF v_job.billing_id IS NOT NULL THEN
    SELECT * INTO v_billing FROM public.image_layer_billing WHERE id = v_job.billing_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Layer billing identity is inconsistent'; END IF;
    billing_id := v_billing.id; outcome := v_billing.status;
    balance := public.usage_remaining(coalesce(v_billing.publisher_id, p_publisher_id));
    RETURN NEXT; RETURN;
  END IF;

  IF v_job.status <> 'queued' THEN RAISE EXCEPTION 'Layer decomposition is not reservable'; END IF;

  IF v_payer <> p_publisher_id AND NOT EXISTS (
    SELECT 1 FROM public.client_workspaces w
     WHERE w.id = v_job.workspace_id
       AND (w.billing_publisher_id = v_payer OR (w.is_personal IS TRUE AND w.created_by = v_payer))
  ) THEN
    RAISE EXCEPTION 'Layer payer is not this workspace''s billing account';
  END IF;

  v_balance := public.usage_take(v_payer, v_reserve, 'il:' || v_billing_id::text);
  IF v_balance = -2 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, v_payer, 'reservation', -v_reserve,
    'Temporary Seedream layer decomposition reservation', NULL, v_billing_id, v_balance);
  INSERT INTO public.image_layer_billing
    (id, decomposition_id, publisher_id, status, reserved_credits, reservation_transaction_id)
  VALUES (v_billing_id, p_decomposition_id, v_payer, 'reserved', v_reserve, v_transaction_id);
  UPDATE public.image_layer_decompositions SET billing_id = v_billing_id, updated_at = now()
   WHERE id = p_decomposition_id;

  billing_id := v_billing_id; outcome := 'reserved'; balance := v_balance;
  RETURN NEXT;
END;
$function$;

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
  p_request_key text,
  p_billing_publisher_id uuid DEFAULT NULL
) RETURNS TABLE(id uuid, status text, size text, created_at timestamp with time zone, reused boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    PERFORM public.reserve_image_layer_credits(v_job_id, p_publisher_id, p_billing_publisher_id);
    SELECT d.* INTO v_job FROM public.image_layer_decompositions AS d WHERE d.id = v_job_id;
  END IF;

  id := v_job.id;
  status := v_job.status;
  size := v_job.size;
  created_at := v_job.created_at;
  reused := v_reused;
  RETURN NEXT;
END;
$function$;

-- Same grants as before: the server's service role only.
REVOKE ALL ON FUNCTION public.queue_seedream_image_edit(
  uuid, uuid, text, uuid, uuid, integer, text, text, jsonb, jsonb, text, uuid, uuid
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_image_layer_credits(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_image_layer_decomposition(
  uuid, text, uuid, uuid, integer, uuid, text, text, text, text, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_seedream_image_edit(
  uuid, uuid, text, uuid, uuid, integer, text, text, jsonb, jsonb, text, uuid, uuid
) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_image_layer_credits(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_image_layer_decomposition(
  uuid, text, uuid, uuid, integer, uuid, text, text, text, text, uuid
) TO service_role;

COMMENT ON COLUMN public.seedream_image_edit_billing.publisher_id IS
  'ENG-1152: the account charged for this edit (the workspace client account when one pays; else the edit owner). Settle and refunds use this account, never seedream_image_edits.publisher_id.';
COMMENT ON COLUMN public.image_layer_billing.publisher_id IS
  'ENG-1152: the account charged for this layer split (the workspace client account when one pays; else the owner). Settle and refunds use this account, never image_layer_decompositions.publisher_id.';

NOTIFY pgrst, 'reload schema';

COMMIT;
