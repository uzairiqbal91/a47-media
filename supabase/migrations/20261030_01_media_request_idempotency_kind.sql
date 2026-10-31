-- ENG-1781 (#4) — one submit is charged once, and the per-person caps hold under parallel submits.
--
-- 1. The idempotency key is unique per (publisher, kind, key), so images can share the column
--    with videos. The staging-only 20261020_mcp_video_idempotency.sql index had no kind; it is
--    replaced here. Safe where that index (or the column) exists already, and where it does not.
-- 2. claim_media_generation_request counts the person's in-flight work and inserts the request
--    row in one transaction under a per-person, per-kind advisory lock (taken inside the
--    function, never held from the app). Count-then-insert in the route let parallel submits
--    pass the caps (4 images, 2 videos in flight, 50 videos an hour).
--    A claim reserves `claimed_slots` until its generation rows exist; after that the rows
--    themselves are counted. A claim with no rows stops counting after 10 minutes, so a crashed
--    request can block a slot only briefly. Releasing a claim (failed deduct, refunded start)
--    sets claimed_slots = 0 and clears the key, because a charged request is referenced by
--    credit_transactions and cannot be deleted.
--
-- deduct_credits and every refund function are unchanged; the route still calls deduct_credits
-- with the claimed request id after this returns 'claimed'.

BEGIN;

ALTER TABLE public.media_generation_requests
  ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE public.media_generation_requests
  ADD COLUMN IF NOT EXISTS claimed_slots integer NOT NULL DEFAULT 0 CHECK (claimed_slots >= 0);

DROP INDEX IF EXISTS public.media_generation_requests_publisher_idempotency_uidx;
CREATE UNIQUE INDEX IF NOT EXISTS media_generation_requests_publisher_kind_idempotency_uidx
  ON public.media_generation_requests (publisher_id, kind, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- The in-flight scan below reads one person's recent requests of one kind.
CREATE INDEX IF NOT EXISTS idx_media_generation_requests_publisher_kind_created
  ON public.media_generation_requests (publisher_id, kind, created_at DESC);

CREATE OR REPLACE FUNCTION public.claim_media_generation_request(
  p_publisher_id uuid,
  p_kind text,
  p_prompt text,
  p_negative_prompt text,
  p_settings jsonb,
  p_slots integer,
  p_max_active integer,
  p_max_hourly integer DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing uuid;
  v_claimed integer;
  v_active integer;
  v_recent integer;
  v_id uuid;
BEGIN
  IF p_kind NOT IN ('image', 'video') THEN RAISE EXCEPTION 'Unsupported media kind: %', p_kind; END IF;
  IF p_slots IS NULL OR p_slots < 1 THEN RAISE EXCEPTION 'Slots must be positive'; END IF;
  IF p_max_active IS NULL OR p_max_active < 1 THEN RAISE EXCEPTION 'Active cap must be positive'; END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('media_generation_requests.claim:' || p_kind || ':' || p_publisher_id::text, 0)
  );

  IF p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_existing FROM public.media_generation_requests
      WHERE publisher_id = p_publisher_id AND kind = p_kind AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN jsonb_build_object('outcome', 'duplicate', 'request_id', v_existing);
    END IF;
  END IF;

  IF p_kind = 'image' THEN
    SELECT COALESCE(sum(r.claimed_slots), 0) INTO v_claimed
      FROM public.media_generation_requests r
      WHERE r.publisher_id = p_publisher_id AND r.kind = 'image' AND r.claimed_slots > 0
        AND r.created_at > now() - interval '10 minutes'
        AND NOT EXISTS (
          SELECT 1 FROM public.ai_image_generations g
          WHERE g.publisher_id = r.publisher_id AND g.media_request_id = r.id
        );
    SELECT count(*) INTO v_active FROM public.ai_image_generations
      WHERE publisher_id = p_publisher_id AND status IN ('pending', 'processing');
    v_recent := 0;
  ELSE
    SELECT COALESCE(sum(r.claimed_slots), 0) INTO v_claimed
      FROM public.media_generation_requests r
      WHERE r.publisher_id = p_publisher_id AND r.kind = 'video' AND r.claimed_slots > 0
        AND r.created_at > now() - interval '10 minutes'
        AND NOT EXISTS (
          SELECT 1 FROM public.ai_video_generations g
          WHERE g.publisher_id = r.publisher_id AND g.media_request_id = r.id
        );
    SELECT count(*) INTO v_active FROM public.ai_video_generations
      WHERE publisher_id = p_publisher_id AND status IN ('pending', 'processing', 'downloading');
    SELECT count(*) INTO v_recent FROM public.ai_video_generations
      WHERE publisher_id = p_publisher_id AND created_at >= now() - interval '1 hour';
  END IF;

  IF v_active + v_claimed + p_slots > p_max_active THEN
    RETURN jsonb_build_object('outcome', 'active_cap', 'active', v_active + v_claimed);
  END IF;
  IF p_max_hourly IS NOT NULL AND v_recent + v_claimed + p_slots > p_max_hourly THEN
    RETURN jsonb_build_object('outcome', 'hourly_cap', 'recent', v_recent + v_claimed);
  END IF;

  INSERT INTO public.media_generation_requests (
    publisher_id, kind, prompt, negative_prompt, settings, idempotency_key, claimed_slots
  ) VALUES (
    p_publisher_id, p_kind, p_prompt, p_negative_prompt, COALESCE(p_settings, '{}'::jsonb),
    p_idempotency_key, p_slots
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object('outcome', 'claimed', 'request_id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_media_generation_request(uuid, text, text, text, jsonb, integer, integer, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_media_generation_request(uuid, text, text, text, jsonb, integer, integer, integer, text)
  TO service_role;

COMMIT;
