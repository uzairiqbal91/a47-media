-- ENG-203: reversible, workspace-scoped semantic colour corrections.
--
-- HAND-RUN IN SUPABASE SQL EDITOR. The application does not apply migrations automatically.
-- Detected evidence remains in `visual_identity.palette`; this JSON stores only deliberate operator
-- overrides for primary, secondary, accent, background, and text.

BEGIN;

ALTER TABLE public.brand_kits
  ADD COLUMN IF NOT EXISTS color_overrides jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.brand_kits
  DROP CONSTRAINT IF EXISTS brand_kits_color_overrides_shape_check;

ALTER TABLE public.brand_kits
  ADD CONSTRAINT brand_kits_color_overrides_shape_check CHECK (
    jsonb_typeof(color_overrides) = 'object'
    AND color_overrides - ARRAY['primary', 'secondary', 'accent', 'background', 'text']::text[] = '{}'::jsonb
    AND (NOT (color_overrides ? 'primary') OR color_overrides->>'primary' ~ '^#[0-9A-Fa-f]{6}$')
    AND (NOT (color_overrides ? 'secondary') OR color_overrides->>'secondary' ~ '^#[0-9A-Fa-f]{6}$')
    AND (NOT (color_overrides ? 'accent') OR color_overrides->>'accent' ~ '^#[0-9A-Fa-f]{6}$')
    AND (NOT (color_overrides ? 'background') OR color_overrides->>'background' ~ '^#[0-9A-Fa-f]{6}$')
    AND (NOT (color_overrides ? 'text') OR color_overrides->>'text' ~ '^#[0-9A-Fa-f]{6}$')
  );

COMMENT ON COLUMN public.brand_kits.color_overrides IS
  'Explicit operator colour-role corrections. Empty object means resolve from selected style/detected evidence.';

COMMIT;

-- Verification:
-- SELECT column_name, data_type, column_default
-- FROM information_schema.columns
-- WHERE table_schema = 'public' AND table_name = 'brand_kits' AND column_name = 'color_overrides';
