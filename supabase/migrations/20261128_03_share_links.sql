-- ENG-2465 (ENG-1203 step 1): share links.
--
-- An owner can switch one finished video or picture to "Anyone with the link". The link is
-- `/s/{code}`; the server looks the code up on every visit and signs ONE file for a few minutes.
-- The file never becomes public. Turning a link off keeps its row (disabled), so a forwarded link
-- stays dead; turning it on again makes a new row with a new code (Andre, 28 Nov).
--
-- Service role only: no anon or authenticated grant and no RLS policy. The visitor never sends an
-- id or a path, only the code. Not a billing table.

CREATE TABLE IF NOT EXISTS public.share_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Videos are hard-deleted, so their links go with them. Pictures are soft-deleted: the
  -- link checker refuses a picture with `deleted_at` set.
  video_id uuid REFERENCES public.ai_video_generations(id) ON DELETE CASCADE,
  image_id uuid REFERENCES public.ai_image_generations(id) ON DELETE CASCADE,
  -- 128 random bits, base64url (22 characters). Stored so the owner can copy the link again.
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{22}$'),
  access text NOT NULL DEFAULT 'anyone_with_link' CHECK (access = 'anyone_with_link'),
  allow_download boolean NOT NULL DEFAULT false,
  title text NOT NULL DEFAULT 'Made with A47' CHECK (char_length(title) BETWEEN 1 AND 120),
  poster_path text,
  -- NULL = never (the v1 default).
  expires_at timestamptz,
  disabled_at timestamptz,
  disabled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  disabled_reason text CHECK (disabled_reason IN ('owner', 'reset', 'staff', 'expired')),
  view_count bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT share_links_one_item CHECK (num_nonnulls(video_id, image_id) = 1),
  CONSTRAINT share_links_disabled_reason CHECK ((disabled_at IS NULL) = (disabled_reason IS NULL))
);

-- One live link per creation.
CREATE UNIQUE INDEX IF NOT EXISTS share_links_live_video ON public.share_links (video_id) WHERE disabled_at IS NULL AND video_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS share_links_live_image ON public.share_links (image_id) WHERE disabled_at IS NULL AND image_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS share_links_owner_live ON public.share_links (owner_id) WHERE disabled_at IS NULL;

COMMENT ON TABLE public.share_links IS
  'ENG-2465: "Anyone with the link" links to one video or picture. Service role only. A turned-off row stays, so its code never works again.';

ALTER TABLE public.share_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.share_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.share_links TO service_role;

-- A link's owner is always the owner of the video or picture it opens, whatever wrote the row.
CREATE OR REPLACE FUNCTION public.share_links_owner_matches()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.video_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.ai_video_generations v WHERE v.id = NEW.video_id AND v.publisher_id = NEW.owner_id
  ) THEN
    RAISE EXCEPTION 'share link owner is not the video''s owner' USING ERRCODE = '42501';
  END IF;
  IF NEW.image_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.ai_image_generations i WHERE i.id = NEW.image_id AND i.publisher_id = NEW.owner_id
  ) THEN
    RAISE EXCEPTION 'share link owner is not the picture''s owner' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.share_links_owner_matches() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS share_links_owner_matches ON public.share_links;
CREATE TRIGGER share_links_owner_matches
  BEFORE INSERT OR UPDATE OF owner_id, video_id, image_id ON public.share_links
  FOR EACH ROW EXECUTE FUNCTION public.share_links_owner_matches();

-- Turn a link on: the live link of this creation, or a new one with `p_code`, or 'limit' when the
-- owner already has 200 live links, or 'blocked' when staff turned this creation's link off. One owner at a time (advisory lock), so two clicks cannot pass
-- the limit together. The caller checks the signed-in person is the owner and the creation is
-- finished; this re-checks ownership (and that a picture is not deleted) from the rows.
CREATE OR REPLACE FUNCTION public.share_link_turn_on(p_owner uuid, p_video_id uuid, p_image_id uuid, p_code text)
RETURNS TABLE (outcome text, link_id uuid, link_code text, link_created_at timestamptz)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_code text;
  v_created timestamptz;
  v_live integer;
BEGIN
  IF p_owner IS NULL OR num_nonnulls(p_video_id, p_image_id) <> 1 THEN
    RAISE EXCEPTION 'share_link_turn_on needs an owner and exactly one of video or picture' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('share_links:' || p_owner::text, 0));

  IF p_video_id IS NOT NULL THEN
    PERFORM 1 FROM public.ai_video_generations v WHERE v.id = p_video_id AND v.publisher_id = p_owner;
  ELSE
    PERFORM 1 FROM public.ai_image_generations i WHERE i.id = p_image_id AND i.publisher_id = p_owner AND i.deleted_at IS NULL;
  END IF;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  -- Staff took this creation's link down: the owner cannot put it straight back up.
  IF EXISTS (
    SELECT 1 FROM public.share_links s
     WHERE s.disabled_reason = 'staff'
       AND (s.video_id = p_video_id OR s.image_id = p_image_id)
  ) THEN
    RETURN QUERY SELECT 'blocked'::text, NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  -- An expired link is no longer live: it stops counting and stops blocking a new one.
  UPDATE public.share_links s
     SET disabled_at = now(), disabled_reason = 'expired', updated_at = now()
   WHERE s.owner_id = p_owner AND s.disabled_at IS NULL AND s.expires_at IS NOT NULL AND s.expires_at <= now();

  SELECT s.id, s.code, s.created_at INTO v_id, v_code, v_created
    FROM public.share_links s
   WHERE s.owner_id = p_owner AND s.disabled_at IS NULL
     AND (s.video_id = p_video_id OR s.image_id = p_image_id)
   LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'existing'::text, v_id, v_code, v_created;
    RETURN;
  END IF;

  -- A live link on a deleted picture opens nothing, so it does not count.
  SELECT count(*) INTO v_live
    FROM public.share_links s
   WHERE s.owner_id = p_owner AND s.disabled_at IS NULL
     AND (s.image_id IS NULL OR EXISTS (
       SELECT 1 FROM public.ai_image_generations i WHERE i.id = s.image_id AND i.deleted_at IS NULL
     ));
  IF v_live >= 200 THEN
    RETURN QUERY SELECT 'limit'::text, NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  INSERT INTO public.share_links (owner_id, video_id, image_id, code)
  VALUES (p_owner, p_video_id, p_image_id, p_code)
  RETURNING share_links.id, share_links.code, share_links.created_at INTO v_id, v_code, v_created;
  RETURN QUERY SELECT 'created'::text, v_id, v_code, v_created;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.share_link_turn_on(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.share_link_turn_on(uuid, uuid, uuid, text) TO service_role;
