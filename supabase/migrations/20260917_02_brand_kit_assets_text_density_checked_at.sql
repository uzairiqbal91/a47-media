-- ENG-709 — when a brand picture was last put in front of the text-density scorer.
--
-- The background pass (`/api/cron/brand-asset-text-density`) picks pictures with
-- `text_density IS NULL`, oldest first, sixteen a tick. A picture the scorer cannot read — a
-- missing storage object, a model refusal, a timeout — writes no density, so without a marker the
-- same sixteen come back every tick forever, paying the vision model each time and never
-- reaching the ~700 pictures behind them. Every attempt stamps this column, scored or not; the
-- pass skips a picture stamped in the last day. Nullable, additive, no data touched.

BEGIN;

ALTER TABLE public.brand_kit_assets
  ADD COLUMN IF NOT EXISTS text_density_checked_at timestamptz;

COMMENT ON COLUMN public.brand_kit_assets.text_density_checked_at IS
  'ENG-709 — last time the text-density scorer attempted this picture (scored or not); the backlog pass retries a failed attempt a day later, not a minute later.';

CREATE INDEX IF NOT EXISTS brand_kit_assets_unscored_backlog_idx
  ON public.brand_kit_assets (created_at)
  WHERE kind = 'image' AND text_density IS NULL;

COMMIT;

-- Verify (run on BOTH databases):
--   select column_name, data_type, is_nullable from information_schema.columns
--    where table_name = 'brand_kit_assets' and column_name = 'text_density_checked_at';
--     → one row, timestamp with time zone, YES
--   select indexname from pg_indexes where indexname = 'brand_kit_assets_unscored_backlog_idx';
--     → one row
