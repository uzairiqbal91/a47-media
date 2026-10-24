-- ENG-1543 — paint progress for one style option.
--
-- spec and preview_paths stay frozen (ENG-1540). Five sets paint at the same time, so progress
-- cannot live on the round's inputs: two sets writing that one jsonb would erase each other.
-- paint_state is one variation's own column. The freeze trigger does not name it, so a set can
-- record each slide as it is stored. This is not a billing column and it does not touch credits,
-- usage, plans, Stripe, or workspace billing.
--
-- Not applied by the agent that added this file.

BEGIN;

ALTER TABLE public.brand_style_variations
  ADD COLUMN IF NOT EXISTS paint_state jsonb
  CHECK (paint_state IS NULL OR jsonb_typeof(paint_state) = 'object');

COMMENT ON COLUMN public.brand_style_variations.paint_state IS
  'ENG-1543: mutable paint progress for one version (status, slide paths). spec and preview_paths stay frozen.';

COMMIT;
