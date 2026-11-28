-- ENG-2396 / ENG-2397 — allow automations.output_type = 'story'.
--
-- Prior check (20261114_01_automation_output_type.sql / staging 20261113):
--   CHECK (output_type = ANY (ARRAY['post'::text, 'ad'::text]))
-- Creating a Story video automation against staging failed with:
--   new row for relation "automations" violates check constraint "automations_output_type_check"
--
-- Variety still lives in automations.selection_criteria.variety (boolean JSON key) — no column.
-- Story videos reuse the existing ad_* columns; ad_product_url stays null.
-- No other CHECK / enum lists automation output types (runs / logs / agent tables unchecked).
--
-- Idempotent: safe to re-run. Keeps every previously allowed value and adds 'story'.

BEGIN;

ALTER TABLE public.automations DROP CONSTRAINT IF EXISTS automations_output_type_check;
ALTER TABLE public.automations
  ADD CONSTRAINT automations_output_type_check
  CHECK (output_type = ANY (ARRAY['post'::text, 'ad'::text, 'story'::text]));

COMMENT ON COLUMN public.automations.output_type IS
  'What each run makes. post: one unpublished feed draft. ad: one make_ad video saved to the library. story: one character story video from brand photos and the series theme instruction. Nothing is posted.';

COMMIT;
