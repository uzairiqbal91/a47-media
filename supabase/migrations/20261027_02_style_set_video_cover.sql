-- ENG-1549 — a style set can open its carousels with a video cover that matches it (a mixed
-- carousel: video cover + photo slides). Only the switch is stored: the cover's video style is
-- built from the set's own plan when it is drawn, so no extra video look is saved. No billing.

ALTER TABLE public.brand_kit_reference_sets
  ADD COLUMN IF NOT EXISTS video_cover boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.brand_kit_reference_sets.video_cover IS
  'ENG-1549: a video carousel of a carousel painted in this set opens with a video cover drawn from the set''s plan (generated sets only).';
