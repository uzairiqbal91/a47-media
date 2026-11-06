-- ENG-1875 — the competitor ad library, staging first.
--
-- One row per competitor ad or post pulled for ad research (ENG-1828): Meta Ad Library ads, TikTok
-- Creative Center top ads, competitors' own TikTok posts and trending TikTok posts. The files live in
-- the private `ad-library` bucket (supabase/infrastructure/20261104_ad_library_bucket.sql), read
-- through signed links only. `labels` is the ENG-1829 detector's output for the whole video.
--
-- These are OTHER brands' ads, kept as an internal research record. They are never a brand's own copy
-- or knowledge (`own-copy-grounding`), so no workspace column: nothing here belongs to a client.
-- Staff only. Clients can never read it. The ingest script writes with the service role.
--
-- Re-runs are safe: (source, source_ad_id) is unique and the script upserts on it.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_library_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL CHECK (category IN ('coffee', 'sneakers', 'skincare')),
  advertiser text,
  source text NOT NULL CHECK (source IN (
    'meta_ad_library', 'tiktok_creative_center', 'tiktok_competitor_profile', 'tiktok_trending_post'
  )),
  source_ad_id text NOT NULL CHECK (char_length(source_ad_id) BETWEEN 1 AND 200),
  searched_for text,
  link text,
  media_type text CHECK (media_type IS NULL OR media_type IN ('IMAGE', 'VIDEO', 'PHOTO SLIDESHOW')),
  text text,
  cta text,
  started_at timestamptz,
  days_running integer CHECK (days_running IS NULL OR days_running >= 0),
  versions integer CHECK (versions IS NULL OR versions >= 1),
  platforms text[],
  length_seconds integer CHECK (length_seconds IS NULL OR length_seconds >= 0),
  plays bigint,
  likes bigint,
  comments bigint,
  shares bigint,
  saves bigint,
  engagement_rate numeric CHECK (engagement_rate IS NULL OR engagement_rate >= 0),
  -- Paths inside the `ad-library` bucket: the video, or the image(s) of an image ad or slideshow.
  storage_paths text[] NOT NULL DEFAULT '{}',
  -- Why a file could not be stored or watched, in plain words. Named, never guessed around.
  unreadable_reason text,
  labels jsonb,
  analysis_cost_usd numeric CHECK (analysis_cost_usd IS NULL OR analysis_cost_usd >= 0),
  analysed_at timestamptz,
  pulled_at timestamptz NOT NULL,
  raw jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_library_items_source_ad_uidx UNIQUE (source, source_ad_id)
);

CREATE INDEX IF NOT EXISTS ad_library_items_category_idx
  ON public.ad_library_items (category, source, pulled_at DESC);

ALTER TABLE public.ad_library_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_library_items_staff_select ON public.ad_library_items;
CREATE POLICY ad_library_items_staff_select
  ON public.ad_library_items FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS ad_library_items_staff_insert ON public.ad_library_items;
CREATE POLICY ad_library_items_staff_insert
  ON public.ad_library_items FOR INSERT TO authenticated
  WITH CHECK (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS ad_library_items_staff_update ON public.ad_library_items;
CREATE POLICY ad_library_items_staff_update
  ON public.ad_library_items FOR UPDATE TO authenticated
  USING (public.is_staff((SELECT auth.uid())))
  WITH CHECK (public.is_staff((SELECT auth.uid())));

-- No delete policy or grant (Ken, 4 Nov): the library only grows. Removing a row is an admin
-- action in the database, not something the app can do.
REVOKE ALL ON public.ad_library_items FROM PUBLIC;
REVOKE ALL ON public.ad_library_items FROM anon;
REVOKE ALL ON public.ad_library_items FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ad_library_items TO authenticated;
GRANT ALL ON public.ad_library_items TO service_role;

COMMENT ON TABLE public.ad_library_items IS
  'ENG-1875: competitor ads kept for internal research (staff only). Files in the private ad-library bucket. Never a brand''s own copy.';
COMMENT ON COLUMN public.ad_library_items.labels IS
  'ENG-1829 detector output for the whole video (hook, format, length, pace, offer, trend). format uses ENG-1842 template ids where they overlap.';

COMMIT;
