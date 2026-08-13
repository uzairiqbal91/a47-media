-- ENG-197: preserve Instagram carousel membership without weakening physical-asset dedupe.
--
-- `brand_kit_assets` remains one row per SHA-1 per kit. That is the stored object.
-- This table records every source occurrence of that object, so the same bytes may belong to
-- multiple posts/runs/slide positions without cloning storage or losing provenance.

CREATE TABLE IF NOT EXISTS public.brand_kit_asset_sources (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_kit_id        uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  asset_id            uuid NOT NULL REFERENCES public.brand_kit_assets(id) ON DELETE CASCADE,
  ingest_run_id       uuid NOT NULL REFERENCES public.brand_kit_ingest_runs(id) ON DELETE CASCADE,

  source_type         text NOT NULL CHECK (source_type IN ('instagram', 'youtube', 'website')),
  source_post_url     text,
  source_post_key     text NOT NULL,
  -- The expiring origin is provenance only. Display still uses the private mirrored object.
  source_url          text NOT NULL,
  source_timestamp    timestamptz,
  caption             text,
  slide_index         integer NOT NULL CHECK (slide_index >= 0),
  slide_count         integer NOT NULL CHECK (slide_count > 0 AND slide_index < slide_count),

  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS brand_kit_asset_sources_occurrence_uidx
  ON public.brand_kit_asset_sources
    (ingest_run_id, source_post_key, slide_index, source_url);

CREATE INDEX IF NOT EXISTS brand_kit_asset_sources_asset_idx
  ON public.brand_kit_asset_sources (asset_id);

CREATE INDEX IF NOT EXISTS brand_kit_asset_sources_kit_post_idx
  ON public.brand_kit_asset_sources
    (brand_kit_id, source_timestamp DESC, source_post_key, slide_index);

ALTER TABLE public.brand_kit_asset_sources ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_kit_asset_sources_staff_select
  ON public.brand_kit_asset_sources;
CREATE POLICY brand_kit_asset_sources_staff_select
  ON public.brand_kit_asset_sources FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- This project grants broad default table privileges to anon/authenticated. Revoke explicitly:
-- RLS does not protect TRUNCATE, and every write belongs behind a service-role route check.
REVOKE ALL ON public.brand_kit_asset_sources FROM anon, authenticated;
GRANT SELECT ON public.brand_kit_asset_sources TO authenticated;

COMMENT ON TABLE public.brand_kit_asset_sources IS
  'Source occurrence and carousel membership for a SHA-1-deduplicated brand_kit_assets row. One physical asset may have many source memberships.';
COMMENT ON COLUMN public.brand_kit_asset_sources.source_url IS
  'Origin provenance only; may be an expiring Instagram CDN URL and must never be used for rendering.';

-- A profile actor may succeed while one child image fails to mirror or the bounded ingest omits
-- older posts. Do not call that fully completed: retain the good assets and expose a terminal,
-- operator-visible partial outcome with image-level counters.
ALTER TABLE public.brand_kit_ingest_runs
  DROP CONSTRAINT IF EXISTS brand_kit_ingest_runs_status_check;
ALTER TABLE public.brand_kit_ingest_runs
  ADD CONSTRAINT brand_kit_ingest_runs_status_check
  CHECK (status IN ('running', 'ingesting', 'completed', 'partial', 'failed'));

ALTER TABLE public.brand_kit_ingest_runs
  ADD COLUMN IF NOT EXISTS image_attempted_count integer NOT NULL DEFAULT 0 CHECK (image_attempted_count >= 0),
  ADD COLUMN IF NOT EXISTS image_mirrored_count integer NOT NULL DEFAULT 0 CHECK (image_mirrored_count >= 0),
  ADD COLUMN IF NOT EXISTS image_reused_count integer NOT NULL DEFAULT 0 CHECK (image_reused_count >= 0),
  ADD COLUMN IF NOT EXISTS image_skipped_count integer NOT NULL DEFAULT 0 CHECK (image_skipped_count >= 0),
  ADD COLUMN IF NOT EXISTS image_truncated_count integer NOT NULL DEFAULT 0 CHECK (image_truncated_count >= 0);
