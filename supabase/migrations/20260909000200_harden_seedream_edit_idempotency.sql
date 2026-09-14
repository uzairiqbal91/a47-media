-- ENG-450 follow-up for staging environments where 20260909000100 was run manually.
-- A request key may only replay the exact same edit; a different request cannot attach to an
-- already active edit for the same source.

BEGIN;

CREATE OR REPLACE FUNCTION public.queue_seedream_image_edit(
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

REVOKE ALL ON FUNCTION public.queue_seedream_image_edit(uuid, uuid, text, uuid, uuid, integer, text, text, jsonb, jsonb, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_seedream_image_edit(uuid, uuid, text, uuid, uuid, integer, text, text, jsonb, jsonb, text, uuid)
  TO service_role;

COMMIT;
