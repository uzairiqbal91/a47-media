-- ENG-2115 (Andre, 15 Nov): a customer gets 5 free brand-voice drafts a day per brand.
--
-- Counting saved drafts was not enough (review): parallel calls all passed the count before any was
-- saved, and a draft that failed (timeout, unusable model answer) saved nothing, so it was never
-- counted. Each ATTEMPT now claims a slot here, under a per-brand lock, BEFORE the website read and the
-- AI call. Service role only. Not billing: nothing is charged; it only limits A47's own AI cost.

CREATE TABLE IF NOT EXISTS public.brand_voice_draft_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  publisher_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS brand_voice_draft_attempts_workspace_created_idx
  ON public.brand_voice_draft_attempts (client_workspace_id, created_at DESC);

ALTER TABLE public.brand_voice_draft_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.brand_voice_draft_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.brand_voice_draft_attempts TO service_role;

-- True when a slot was claimed (and recorded); false when the brand already used p_limit in 24 hours.
CREATE OR REPLACE FUNCTION public.claim_brand_voice_draft(
  p_workspace_id uuid,
  p_publisher_id uuid,
  p_limit integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_workspace_id IS NULL OR p_publisher_id IS NULL OR p_limit IS NULL OR p_limit < 1 THEN
    RAISE EXCEPTION 'bad_input';
  END IF;
  -- One claim at a time per brand, so parallel calls cannot all see the same count.
  PERFORM pg_advisory_xact_lock(hashtextextended('brand_voice_draft:' || p_workspace_id::text, 0));
  SELECT count(*) INTO v_count
    FROM public.brand_voice_draft_attempts
    WHERE client_workspace_id = p_workspace_id
      AND created_at > now() - interval '24 hours';
  IF v_count >= p_limit THEN
    RETURN false;
  END IF;
  INSERT INTO public.brand_voice_draft_attempts (client_workspace_id, publisher_id)
    VALUES (p_workspace_id, p_publisher_id);
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_brand_voice_draft(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.claim_brand_voice_draft(uuid, uuid, integer) TO service_role;
