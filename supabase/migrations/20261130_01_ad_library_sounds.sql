-- ENG-2480 part 4 — how many TikTok videos use each sound in the competitor ad library, checked weekly.
--
-- One row per TikTok sound (`ad_library_items.raw->musicMeta->>musicId`). The weekly cron
-- (/api/cron/ad-sound-check) keeps the latest count and the one before it, so the page can show how
-- fast a sound grew and flag it as trending. Nothing about trending is stored: it is worked out from
-- the two counts when the page is read (src/lib/ads/ad-sound.ts).
--
-- Staff-only research data with no workspace, like ad_library_items. Only the cron (service role)
-- writes; staff read it through the Ads page.

CREATE TABLE IF NOT EXISTS public.ad_library_sounds (
  music_id text PRIMARY KEY,
  -- Videos on TikTok using the sound at the last check, and at the check before it.
  video_count bigint,
  checked_at timestamptz,
  video_count_prev bigint,
  checked_at_prev timestamptz,
  -- A lookup whose outcome is unknown (the run may have billed) is not retried before this time.
  skip_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ad_library_sounds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_library_sounds_staff_select ON public.ad_library_sounds;
CREATE POLICY ad_library_sounds_staff_select
  ON public.ad_library_sounds FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

REVOKE ALL ON public.ad_library_sounds FROM PUBLIC;
REVOKE ALL ON public.ad_library_sounds FROM anon;
REVOKE ALL ON public.ad_library_sounds FROM authenticated;
GRANT SELECT ON public.ad_library_sounds TO authenticated;
GRANT ALL ON public.ad_library_sounds TO service_role;

COMMENT ON TABLE public.ad_library_sounds IS
  'ENG-2480: how many TikTok videos use each sound in the competitor ad library (staff only), with the previous weekly count for trending.';
