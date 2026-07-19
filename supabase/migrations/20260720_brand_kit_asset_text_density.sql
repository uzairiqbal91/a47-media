-- #345 — per-asset text-density score, so text-heavy brand references are kept OUT of Seedream's
-- reference-image conditioning (Seedream imitates letterforms it sees in a busy IG post / YouTube
-- thumbnail and leaks "ghost text" into the generated field).
--
-- PENDING PROD APPLICATION — HAND-RUN IN PROD BEFORE THE CODE MERGES (R-S1: nothing in CI deploys the
-- database). The integration harness applies every file in supabase/migrations/ on top of the
-- baseline (global-setup.ts globs the directory in filename order), so this is exercised there first.
--
-- ─── Why no grants block ───
--
-- brand_kit_assets already exists (20260715_brand_kit_ingest.sql) with its grants asserted (anon
-- nothing, authenticated SELECT-only, RLS staff-scoped). ADD COLUMN inherits the table's existing
-- grants — it does NOT re-trigger ALTER DEFAULT PRIVILEGES, and the TRUNCATE footgun applies only to
-- a NEWLY CREATED table. So no REVOKE/GRANT is needed or wanted here.
--
-- ─── Nullable, no default — NULL means "not yet scored" ───
--
-- The scorer (src/lib/ingest/score-brand-asset.ts) is best-effort and runs AFTER the asset row is
-- written, so a freshly-mirrored/uploaded asset is unscored (NULL) for a beat, and legacy rows stay
-- NULL forever until a re-ingest. The read gate (loadClientImageBranding) FAILS OPEN on NULL — an
-- unscored asset is still usable — and only EXCLUDES is_usable = false. So no default is set: a
-- default true would be indistinguishable from "scored and clean", and a default false would hide
-- every legacy reference until re-scored.

BEGIN;

ALTER TABLE public.brand_kit_assets
  ADD COLUMN IF NOT EXISTS text_density numeric,   -- 0..1: fraction of the frame occupied by text/letterforms
  ADD COLUMN IF NOT EXISTS is_usable    boolean;   -- false = text-dominated, excluded as a style ref; NULL = unscored

COMMENT ON COLUMN public.brand_kit_assets.text_density IS
  '#345 vision score, 0..1 — fraction of the image occupied by text/letterforms/logos. Lower ranks higher as a Seedream style reference. NULL = not yet scored.';
COMMENT ON COLUMN public.brand_kit_assets.is_usable IS
  '#345 vision verdict — false when the image is text-dominated (screenshot/headline/heavy caption) and must NOT condition Seedream. NULL = unscored (read gate fails open).';

COMMIT;

-- Verify:
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--     WHERE table_schema='public' AND table_name='brand_kit_assets'
--       AND column_name IN ('text_density','is_usable');   -> numeric/YES, boolean/YES
