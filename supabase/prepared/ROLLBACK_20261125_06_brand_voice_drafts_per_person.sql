-- Rolls back 20261125_06_brand_voice_drafts_per_person.sql (ENG-2384). Idempotent, no data change.
-- Reopens the hole: free drafts are counted per brand only, so archiving and adding a brand gives 5 more.

BEGIN;

SET LOCAL lock_timeout = '3s';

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

DROP INDEX IF EXISTS public.brand_voice_draft_attempts_publisher_created_idx;

COMMIT;
