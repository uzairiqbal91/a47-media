-- ENG-787 — "Add a source: Post link". One Instagram post (a photo or a carousel) is read on its
-- own, its slides land as a reference set, and the set is selected as the style. The run and the
-- occurrence rows it writes carry the new source type so the Look screen can tell a post read
-- from an account read.
--
-- Both CHECK constraints were written inline (20260715, 20260728) with Postgres' default names,
-- which are what the staging and prod catalogs hold (verified 2026-09-22).

BEGIN;

ALTER TABLE public.brand_kit_ingest_runs
  DROP CONSTRAINT IF EXISTS brand_kit_ingest_runs_source_type_check;
ALTER TABLE public.brand_kit_ingest_runs
  ADD CONSTRAINT brand_kit_ingest_runs_source_type_check
  CHECK (source_type IN ('instagram', 'instagram_post', 'youtube', 'website'));

ALTER TABLE public.brand_kit_asset_sources
  DROP CONSTRAINT IF EXISTS brand_kit_asset_sources_source_type_check;
ALTER TABLE public.brand_kit_asset_sources
  ADD CONSTRAINT brand_kit_asset_sources_source_type_check
  CHECK (source_type IN ('instagram', 'instagram_post', 'youtube', 'website'));

COMMIT;

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT conrelid::regclass, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conname IN ('brand_kit_ingest_runs_source_type_check', 'brand_kit_asset_sources_source_type_check');
--   -- expected: both lists include 'instagram_post'
--   SELECT count(*) FROM brand_kit_ingest_runs WHERE source_type NOT IN ('instagram', 'instagram_post', 'youtube', 'website');
--   -- expected: 0
