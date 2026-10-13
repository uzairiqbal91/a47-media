-- ENG-1265 (V1, parent ENG-1264) — video style KITS for style-matched reels and video carousels
-- (Andre, 13 Oct). A kit is a set of page templates with named boxes (`src/lib/clip-reel/video-kit.ts`),
-- saved in `brand_reel_styles` next to the reel recipes, with its own format and its own default.
--
-- A kit row has `kit` and `format`; a recipe row has neither. The two never share a default: a kit
-- row is never `is_default`, so `resolveReelStyle` (morning reels, slideshows, roundups, video
-- carousels) never sees one, and `brand_kits.reel_template` is not touched. Picking a ready-made look
-- copies it into a row with origin 'preset'.
--
-- Additive only; service-role only, as the table already is.

BEGIN;

ALTER TABLE public.brand_reel_styles
  ADD COLUMN IF NOT EXISTS kit            jsonb,
  ADD COLUMN IF NOT EXISTS format         text,
  ADD COLUMN IF NOT EXISTS origin         text,
  ADD COLUMN IF NOT EXISTS is_kit_default boolean NOT NULL DEFAULT false;

ALTER TABLE public.brand_reel_styles
  DROP CONSTRAINT IF EXISTS brand_reel_styles_format_check,
  DROP CONSTRAINT IF EXISTS brand_reel_styles_origin_check,
  DROP CONSTRAINT IF EXISTS brand_reel_styles_kit_shape,
  DROP CONSTRAINT IF EXISTS brand_reel_styles_kit_default_check;

ALTER TABLE public.brand_reel_styles
  ADD CONSTRAINT brand_reel_styles_format_check CHECK (format IS NULL OR format IN ('reel', 'carousel')),
  ADD CONSTRAINT brand_reel_styles_origin_check CHECK (origin IS NULL OR origin IN ('preset', 'learned', 'template_image', 'chat_reference')),
  -- A kit row carries its format and origin and is never the reel recipes' default.
  ADD CONSTRAINT brand_reel_styles_kit_shape CHECK (
    (kit IS NULL AND format IS NULL AND origin IS NULL AND NOT is_kit_default)
    OR (kit IS NOT NULL AND format IS NOT NULL AND origin IS NOT NULL AND NOT is_default)
  ),
  -- Only a confirmed kit can be a default.
  ADD CONSTRAINT brand_reel_styles_kit_default_check CHECK (NOT is_kit_default OR status = 'confirmed');

-- One default kit per brand per format.
CREATE UNIQUE INDEX IF NOT EXISTS brand_reel_styles_one_kit_default
  ON public.brand_reel_styles (client_workspace_id, format) WHERE is_kit_default;

COMMIT;
