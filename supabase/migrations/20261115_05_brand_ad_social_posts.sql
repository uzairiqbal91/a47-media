-- ENG-2116 (Andre, 15 Nov): post a brand's ad to that brand's own connected accounts.
--
-- `claim_creator_video_social_posts` only claims a person's untagged video (client_workspace_id IS
-- NULL), which is right for the dashboard Library. A brand's ad is filed under its brand workspace, so
-- this sibling claims a video ONLY when it belongs to the named brand. It writes the same
-- creator_video_social_posts rows, so the existing submit, poll and settle code runs unchanged. The
-- original function is not touched. The app checks the caller may post for that brand (owner or staff)
-- and picks the brand's own connected accounts. Service role only. Not billing.

CREATE OR REPLACE FUNCTION public.claim_brand_ad_social_posts(
  p_generation_id uuid,
  p_publisher_id uuid,
  p_workspace_id uuid,
  p_posts jsonb
)
RETURNS SETOF public.creator_video_social_posts LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE v_post jsonb;
BEGIN
  IF p_workspace_id IS NULL THEN
    RAISE EXCEPTION 'A brand is required' USING ERRCODE = '22023';
  END IF;
  -- The DELETE trigger and this claim lock the same source, before any storage cleanup.
  PERFORM 1 FROM public.ai_video_generations g WHERE g.id = p_generation_id
    AND g.publisher_id = p_publisher_id AND g.client_workspace_id = p_workspace_id
    AND g.status = 'completed' AND g.video_url IS NOT NULL
    AND g.seedance_draft_role IS DISTINCT FROM 'preview' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Brand ad is not available for posting' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_posts) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid post destinations' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_posts) NOT BETWEEN 1 AND 3
    OR (SELECT count(DISTINCT value->>'platform') FROM jsonb_array_elements(p_posts)) <> jsonb_array_length(p_posts) THEN
    RAISE EXCEPTION 'Invalid post destinations' USING ERRCODE = '22023';
  END IF;
  FOR v_post IN SELECT value FROM jsonb_array_elements(p_posts) LOOP
    IF v_post->>'platform' IS NULL OR v_post->>'platform' NOT IN ('youtube','instagram','tiktok') OR jsonb_typeof(v_post->'payload') IS DISTINCT FROM 'object'
      OR v_post->'payload'->>'workspaceId' IS DISTINCT FROM p_workspace_id::text THEN
      RAISE EXCEPTION 'Invalid post snapshot' USING ERRCODE = '22023';
    END IF;
    RETURN QUERY INSERT INTO public.creator_video_social_posts(generation_id,publisher_id,platform,status,payload)
      VALUES(p_generation_id,p_publisher_id,v_post->>'platform','uploading',v_post->'payload')
      ON CONFLICT (generation_id,platform) DO UPDATE SET
        attempt_id = gen_random_uuid(), publisher_id = EXCLUDED.publisher_id,
        status = 'uploading', provider_post_id = NULL, error_message = NULL, url = NULL,
        payload = EXCLUDED.payload, submitted_at = now(), updated_at = now()
      WHERE creator_video_social_posts.status = 'failed' RETURNING *;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_brand_ad_social_posts(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_brand_ad_social_posts(uuid,uuid,uuid,jsonb) TO service_role;
