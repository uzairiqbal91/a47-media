-- ENG-2384 — free brand-voice drafts are counted per person as well as per brand.
--
-- STAGING first. Billing-adjacent (A47 pays for these drafts): production needs Andre's explicit written OK.
--
-- Why: the limit counted per brand only. A customer could archive a brand, add it again, and get 5 more free
-- drafts, as often as they liked.
--
-- Now a claim must also fit the person's own count: 5 (`p_limit`) for each live brand they have made in chat, over
-- 24 hours, 5 brands at most (add_brand's BRAND_LIMIT), so 25 a day at most. Attempts on archived brands still
-- count, and archiving then adding leaves the number of live brands the same, so it gives nothing. Somebody who
-- archives nothing gets exactly what they get today.
--
-- It also refuses ('brand_not_claimable') a brand that is archived, or is not the caller's own brand made in chat.
-- The only caller checked that moments before, so this covers a brand archived while the call was running.
--
-- Same name, arguments and answer as before (20261115_04), so deployed code works before and after this, and a
-- Vercel rollback is safe. Still SECURITY INVOKER and service role only. No data change. Idempotent.
-- Rollback: supabase/prepared/ROLLBACK_20261125_06_brand_voice_drafts_per_person.sql

BEGIN;

SET LOCAL lock_timeout = '3s';

CREATE INDEX IF NOT EXISTS brand_voice_draft_attempts_publisher_created_idx
  ON public.brand_voice_draft_attempts (publisher_id, created_at DESC);

-- True when a slot was claimed (and recorded); false when the brand or the person has no free draft left today.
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
  v_live_brands integer;
BEGIN
  IF p_workspace_id IS NULL OR p_publisher_id IS NULL OR p_limit IS NULL OR p_limit < 1 THEN
    RAISE EXCEPTION 'bad_input';
  END IF;
  -- One claim at a time per person, then per brand, so parallel calls (on one brand or on several) cannot all
  -- see the same count. Always in this order, so two claims never wait for each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('brand_voice_draft_person:' || p_publisher_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('brand_voice_draft:' || p_workspace_id::text, 0));

  IF NOT EXISTS (
    SELECT 1 FROM public.client_workspaces
    WHERE id = p_workspace_id
      AND created_by = p_publisher_id
      AND origin = 'chat'
      AND is_personal = false
      AND archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'brand_not_claimable';
  END IF;

  SELECT count(*) INTO v_count
    FROM public.brand_voice_draft_attempts
    WHERE client_workspace_id = p_workspace_id
      AND created_at > now() - interval '24 hours';
  IF v_count >= p_limit THEN
    RETURN false;
  END IF;

  SELECT count(*) INTO v_live_brands
    FROM public.client_workspaces
    WHERE created_by = p_publisher_id
      AND origin = 'chat'
      AND is_personal = false
      AND archived_at IS NULL;
  SELECT count(*) INTO v_count
    FROM public.brand_voice_draft_attempts
    WHERE publisher_id = p_publisher_id
      AND created_at > now() - interval '24 hours';
  IF v_count >= p_limit * LEAST(v_live_brands, 5) THEN
    RETURN false;
  END IF;

  INSERT INTO public.brand_voice_draft_attempts (client_workspace_id, publisher_id)
    VALUES (p_workspace_id, p_publisher_id);
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_brand_voice_draft(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.claim_brand_voice_draft(uuid, uuid, integer) TO service_role;

COMMIT;
