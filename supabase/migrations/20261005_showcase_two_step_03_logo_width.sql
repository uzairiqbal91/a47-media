-- The confirmed A47 Media mark on a vertical 480p frame is half the picture width.
-- The earlier cap of 0.28 made that size impossible to store.

ALTER TABLE public.showcase_intake DROP CONSTRAINT IF EXISTS showcase_intake_logo_width_check;
ALTER TABLE public.showcase_intake
  ADD CONSTRAINT showcase_intake_logo_width_check
  CHECK (logo_width_ratio IS NULL OR (logo_width_ratio >= 0.08 AND logo_width_ratio <= 0.5));
