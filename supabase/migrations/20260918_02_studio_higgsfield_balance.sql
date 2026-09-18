-- ENG-728: Studio shows a running Higgsfield balance.
--
-- Higgsfield exposes no balance endpoint to the API key (verified 2026-09-18: the console reads it
-- through a browser session). So the admin types the console figure into Studio settings and the
-- overview subtracts every charged job's estimate created after that confirmation. Both columns are
-- null until the admin confirms once; the overview then shows the chip.

BEGIN;

ALTER TABLE public.studio_settings
  ADD COLUMN IF NOT EXISTS higgsfield_balance_usd          numeric(10, 2),
  ADD COLUMN IF NOT EXISTS higgsfield_balance_confirmed_at timestamptz;

COMMIT;
