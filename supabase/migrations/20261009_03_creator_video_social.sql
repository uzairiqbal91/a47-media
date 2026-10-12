-- ENG-1136: personal creator posting has no newsroom run or editorial output.
BEGIN;

CREATE TABLE public.creator_video_social_drafts (
  generation_id uuid PRIMARY KEY REFERENCES public.ai_video_generations(id) ON DELETE CASCADE,
  publisher_id uuid NOT NULL REFERENCES auth.users(id),
  caption text NOT NULL DEFAULT '',
  platforms text[] NOT NULL DEFAULT '{}',
  cover_seconds numeric NOT NULL DEFAULT 0 CHECK (cover_seconds >= 0 AND cover_seconds <= 120),
  cover_path text,
  vertical_path text,
  settings jsonb NOT NULL DEFAULT '{"youtube":{"title":"","privacy":"public"},"tiktok":{"privacy":"SELF_ONLY","is_ai_generated":true,"allow_comment":false,"allow_duet":false,"allow_stitch":false}}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (platforms <@ ARRAY['youtube','instagram','tiktok']::text[]),
  CHECK (char_length(caption) <= 10000)
);

CREATE TABLE public.creator_video_social_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_id uuid NOT NULL REFERENCES public.ai_video_generations(id) ON DELETE CASCADE,
  publisher_id uuid NOT NULL REFERENCES auth.users(id),
  platform text NOT NULL CHECK (platform IN ('youtube','instagram','tiktok')),
  attempt_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  provider_post_id text,
  status text NOT NULL CHECK (status IN ('uploading','completed','failed')),
  error_message text,
  url text,
  payload jsonb NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (generation_id, platform)
);

CREATE INDEX creator_video_social_posts_reconcile ON public.creator_video_social_posts(updated_at)
  WHERE status = 'uploading';
CREATE INDEX creator_video_social_posts_provider ON public.creator_video_social_posts(provider_post_id)
  WHERE provider_post_id IS NOT NULL;
ALTER TABLE public.creator_video_social_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creator_video_social_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.creator_video_social_drafts, public.creator_video_social_posts FROM anon, authenticated;
GRANT SELECT ON public.creator_video_social_drafts TO authenticated;
-- Account identifiers and immutable private-media snapshots are server-only.
GRANT SELECT (generation_id, publisher_id, platform, attempt_id, status, error_message, url, submitted_at, updated_at)
  ON public.creator_video_social_posts TO authenticated;
GRANT ALL ON public.creator_video_social_drafts, public.creator_video_social_posts TO service_role;

CREATE POLICY creator_video_social_draft_owner ON public.creator_video_social_drafts
  FOR SELECT TO authenticated USING (
    publisher_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.ai_video_generations g WHERE g.id = generation_id
      AND g.publisher_id = auth.uid() AND g.client_workspace_id IS NULL
    )
  );
CREATE POLICY creator_video_social_post_owner ON public.creator_video_social_posts
  FOR SELECT TO authenticated USING (
    publisher_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.ai_video_generations g WHERE g.id = generation_id
      AND g.publisher_id = auth.uid() AND g.client_workspace_id IS NULL
    )
  );

CREATE FUNCTION public.claim_creator_video_social_posts(p_generation_id uuid, p_publisher_id uuid, p_posts jsonb)
RETURNS SETOF public.creator_video_social_posts LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE v_post jsonb;
BEGIN
  -- The DELETE trigger and this claim lock the same source, before any storage cleanup.
  PERFORM 1 FROM public.ai_video_generations g WHERE g.id = p_generation_id
    AND g.publisher_id = p_publisher_id AND g.client_workspace_id IS NULL
    AND g.status = 'completed' AND g.video_url IS NOT NULL
    AND g.seedance_draft_role IS DISTINCT FROM 'preview' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Creator video is not available for posting' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_posts) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid post destinations' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_posts) NOT BETWEEN 1 AND 3
    OR (SELECT count(DISTINCT value->>'platform') FROM jsonb_array_elements(p_posts)) <> jsonb_array_length(p_posts) THEN
    RAISE EXCEPTION 'Invalid post destinations' USING ERRCODE = '22023';
  END IF;
  FOR v_post IN SELECT value FROM jsonb_array_elements(p_posts) LOOP
    IF v_post->>'platform' IS NULL OR v_post->>'platform' NOT IN ('youtube','instagram','tiktok') OR jsonb_typeof(v_post->'payload') IS DISTINCT FROM 'object' THEN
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
REVOKE ALL ON FUNCTION public.claim_creator_video_social_posts(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_creator_video_social_posts(uuid,uuid,jsonb) TO service_role;

CREATE FUNCTION public.protect_creator_video_social_upload() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.creator_video_social_posts WHERE generation_id = OLD.id AND status = 'uploading') THEN
    RAISE EXCEPTION 'This video is still posting. Wait before deleting it.' USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_creator_video_social_upload() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_creator_video_social_upload BEFORE DELETE ON public.ai_video_generations
  FOR EACH ROW EXECUTE FUNCTION public.protect_creator_video_social_upload();

COMMIT;
