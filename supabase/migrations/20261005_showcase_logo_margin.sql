-- The confirmed corner gap is 36px on a 608px-wide picture.
-- On a 1920-wide frame that is 114px, which the old cap of 96 cannot store.

ALTER TABLE public.showcase_intake DROP CONSTRAINT IF EXISTS showcase_intake_logo_margin_check;
ALTER TABLE public.showcase_intake
  ADD CONSTRAINT showcase_intake_logo_margin_check
  CHECK (logo_margin_px IS NULL OR (logo_margin_px >= 8 AND logo_margin_px <= 128));
