-- Give consumer media billing a durable request group. A single submission can create
-- many generations and several legitimate refund rows, so this must not reuse dedupe_id.

BEGIN;

CREATE TABLE public.media_generation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('image', 'video')),
  prompt text NOT NULL,
  negative_prompt text,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The request link is only valid within its owner. A plain FK on id would let a
-- service-side caller accidentally attach one publisher's ledger row to another
-- publisher's request.
ALTER TABLE public.media_generation_requests
  ADD CONSTRAINT media_generation_requests_publisher_id_id_key UNIQUE (publisher_id, id);

ALTER TABLE public.credit_transactions
  ADD COLUMN media_request_id uuid,
  ADD CONSTRAINT credit_transactions_media_request_owner_fkey
    FOREIGN KEY (publisher_id, media_request_id)
    REFERENCES public.media_generation_requests(publisher_id, id);
ALTER TABLE public.ai_image_generations
  ADD COLUMN media_request_id uuid,
  ADD CONSTRAINT ai_image_generations_media_request_owner_fkey
    FOREIGN KEY (publisher_id, media_request_id)
    REFERENCES public.media_generation_requests(publisher_id, id);
ALTER TABLE public.ai_video_generations
  ADD COLUMN media_request_id uuid,
  ADD CONSTRAINT ai_video_generations_media_request_owner_fkey
    FOREIGN KEY (publisher_id, media_request_id)
    REFERENCES public.media_generation_requests(publisher_id, id);

CREATE INDEX idx_credit_transactions_media_request
  ON public.credit_transactions (publisher_id, media_request_id, created_at DESC)
  WHERE media_request_id IS NOT NULL;
CREATE INDEX idx_ai_image_generations_media_request
  ON public.ai_image_generations (publisher_id, media_request_id)
  WHERE media_request_id IS NOT NULL;
CREATE INDEX idx_ai_video_generations_media_request
  ON public.ai_video_generations (publisher_id, media_request_id)
  WHERE media_request_id IS NOT NULL;

ALTER TABLE public.media_generation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.media_generation_requests FROM anon, authenticated;
GRANT SELECT ON TABLE public.media_generation_requests TO authenticated;
GRANT ALL ON TABLE public.media_generation_requests TO service_role;

CREATE POLICY media_generation_requests_select_own
  ON public.media_generation_requests
  FOR SELECT TO authenticated
  USING (publisher_id = auth.uid());

-- PostgreSQL identifies functions by argument count, so replace (rather than overload)
-- these service-role RPCs. Overloads with default arguments are ambiguous to PostgREST.
DROP FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid);
CREATE FUNCTION public.deduct_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video generation'::text,
  p_related_id uuid DEFAULT NULL::uuid,
  p_dedupe_id uuid DEFAULT NULL::uuid,
  p_media_request_id uuid DEFAULT NULL::uuid
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_balance integer; v_new_balance integer;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  SELECT balance INTO v_balance FROM public.credits
    WHERE publisher_id = p_publisher_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient credits'; END IF;
  IF p_dedupe_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.credit_transactions
    WHERE publisher_id = p_publisher_id AND type = 'deduction' AND dedupe_id = p_dedupe_id
  ) THEN RETURN -1; END IF;
  IF v_balance < p_amount THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  UPDATE public.credits SET balance = balance - p_amount, updated_at = now()
    WHERE publisher_id = p_publisher_id RETURNING balance INTO v_new_balance;
  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, dedupe_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id, 'deduction', -p_amount, p_description, p_related_id, p_dedupe_id, p_media_request_id, v_new_balance
  );
  RETURN v_new_balance;
END;
$$;

DROP FUNCTION public.refund_credits(uuid, integer, text, uuid, uuid);
CREATE FUNCTION public.refund_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video refund'::text,
  p_related_id uuid DEFAULT NULL::uuid,
  p_video_gen_id uuid DEFAULT NULL::uuid,
  p_media_request_id uuid DEFAULT NULL::uuid
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_new_balance integer; v_row_request_id uuid; v_media_request_id uuid;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_video_gen_id IS NOT NULL THEN
    UPDATE public.ai_video_generations
      SET credits_refunded = true
      WHERE id = p_video_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id
      RETURNING media_request_id INTO v_row_request_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;
  -- A generation's stored request is authoritative. p_media_request_id is only
  -- for refunds made before a generation row exists (for example, a batch insert
  -- failure), so it must not relink a generation-specific refund.
  v_media_request_id := COALESCE(v_row_request_id, p_media_request_id);

  UPDATE public.credits SET balance = balance + p_amount, updated_at = now()
    WHERE publisher_id = p_publisher_id RETURNING balance INTO v_new_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credits row not found for publisher'; END IF;

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id, 'refund', p_amount, p_description, p_related_id, v_media_request_id, v_new_balance
  );
  RETURN v_new_balance;
END;
$$;

DROP FUNCTION public.refund_image_credits(uuid, integer, text, uuid);
CREATE FUNCTION public.refund_image_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Image refund'::text,
  p_image_gen_id uuid DEFAULT NULL::uuid
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_new_balance integer; v_media_request_id uuid;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_image_gen_id IS NOT NULL THEN
    UPDATE public.ai_image_generations
      SET credits_refunded = true
      WHERE id = p_image_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id
      RETURNING media_request_id INTO v_media_request_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  UPDATE public.credits SET balance = balance + p_amount, updated_at = now()
    WHERE publisher_id = p_publisher_id RETURNING balance INTO v_new_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credits row not found for publisher'; END IF;

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id, 'refund', p_amount, p_description, NULL, v_media_request_id, v_new_balance
  );
  RETURN v_new_balance;
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_ai_video_credits(
  p_publisher_id uuid,
  p_video_gen_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video usage adjustment'::text
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_new_balance integer; v_media_request_id uuid;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_video_gen_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.credit_transactions WHERE dedupe_id = p_video_gen_id AND type = 'refund'
  ) THEN RETURN -1; END IF;

  UPDATE public.ai_video_generations
    SET credit_cost = credit_cost - p_amount
    WHERE id = p_video_gen_id AND publisher_id = p_publisher_id AND credit_cost >= p_amount
    RETURNING media_request_id INTO v_media_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Generation credit cost cannot be adjusted'; END IF;

  UPDATE public.credits SET balance = balance + p_amount, updated_at = now()
    WHERE publisher_id = p_publisher_id RETURNING balance INTO v_new_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credits row not found for publisher'; END IF;

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, dedupe_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id, 'refund', p_amount, p_description, NULL, p_video_gen_id, v_media_request_id, v_new_balance
  );
  RETURN v_new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.refund_credits(uuid, integer, text, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_credits(uuid, integer, text, uuid, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.refund_image_credits(uuid, integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_image_credits(uuid, integer, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.adjust_ai_video_credits(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_ai_video_credits(uuid, uuid, integer, text) TO service_role;

COMMIT;
