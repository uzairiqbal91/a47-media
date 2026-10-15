-- ENG-1250 — the Topaz block offers more upscale models (Proteus variants, Starlight, Astra).
--
-- MANUAL RUN ONLY — apply in the STAGING Supabase SQL Editor. Do not apply_migration.
-- Do not run against production: it is part of a billing change and needs Andre's written OK first.
--
-- Run AFTER 20261013_04_video_upscales.sql. The app writes these columns on every new upscale, so
-- apply this before using the new code. Rows from before it keep Proteus ('prob-4'), which is what
-- they ran on. No money logic changes: the price is still the Topaz quote, charged on the row.
--
-- Finished upscales keep model 'topaz-proteus' in ai_video_generations ("Topaz upscale" in the
-- library); the Topaz model is written into that row's prompt instead, so the model CHECK on
-- ai_video_generations does not change.

BEGIN;

ALTER TABLE public.video_upscales
  ADD COLUMN topaz_model text NOT NULL DEFAULT 'prob-4'
    CHECK (topaz_model ~ '^[a-z0-9.-]{2,20}$'),
  ADD COLUMN topaz_settings jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(topaz_settings) = 'object');

COMMENT ON COLUMN public.video_upscales.topaz_model IS
  'Topaz filter model id the job ran on (src/lib/ai/topaz-models.ts), e.g. prob-4, slp-2.6, ast-2.';
COMMENT ON COLUMN public.video_upscales.topaz_settings IS
  'The model settings sent to Topaz (sharpness, creativity, prompt), already clamped by the app.';

COMMIT;
