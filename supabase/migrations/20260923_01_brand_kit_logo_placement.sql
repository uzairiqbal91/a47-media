-- ENG-803 — where the brand's logo goes on a carousel slide or Graphic, and how big it is.
--
-- Today there is no setting: the logo is placed where the STYLE REFERENCE had its own logo (or a
-- fixed top-right default), so a brand whose reference carries its mark on the right gets its own
-- mark on the right. Asad (22 Sep): "can we fix the logo position itself… size and the logo
-- placement on each slide". When set, this setting WINS over the reference; NULL keeps today's
-- behaviour exactly.
--
-- A column of its own, not a key on `visual_identity`: that object is written wholesale by several
-- paths (style selection, scans, reset), and a key riding on it can be dropped by any of them.

BEGIN;

ALTER TABLE public.brand_kits
  ADD COLUMN IF NOT EXISTS logo_placement jsonb;

ALTER TABLE public.brand_kits
  DROP CONSTRAINT IF EXISTS brand_kits_logo_placement_shape_check;

ALTER TABLE public.brand_kits
  ADD CONSTRAINT brand_kits_logo_placement_shape_check CHECK (
    logo_placement IS NULL
    OR (
      jsonb_typeof(logo_placement) = 'object'
      AND logo_placement - ARRAY['position', 'size']::text[] = '{}'::jsonb
      AND logo_placement->>'position' IN ('top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right')
      AND logo_placement->>'size' IN ('small', 'medium', 'large')
    )
  );

COMMENT ON COLUMN public.brand_kits.logo_placement IS
  'ENG-803: {position, size} for the logo on carousel slides and Graphics. NULL = follow the style reference (today''s behaviour).';

COMMIT;

-- Verify (run on BOTH prod and staging):
-- SELECT column_name, data_type, is_nullable FROM information_schema.columns
--  WHERE table_schema = 'public' AND table_name = 'brand_kits' AND column_name = 'logo_placement';
--   → one row: jsonb, YES
-- SELECT count(*) FROM public.brand_kits WHERE logo_placement IS NOT NULL;   → 0
-- SELECT conname FROM pg_constraint WHERE conname = 'brand_kits_logo_placement_shape_check';  → one row
