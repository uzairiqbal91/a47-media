-- ============================================================================
-- MIGRATION: DROP the retired `content_outputs.infographic_image` column (ENG-708, PR A′)
-- ============================================================================
--
-- APPLIED TO PROD + STAGING 2026-09-18 (Supabase MCP / psql), after PR #1001 was live.
--
-- Gate (met before this was applied): PR #1001 (ENG-708 A) is live on production and on the
-- main branch that every preview builds from, so NO code reads or writes this column any more —
-- every SELECT list, type and fallback that named it was removed there. Applying this while an
-- older deployment still selected the column would 400 every publish gate read
-- (`column does not exist`), carousels included. Order is load-bearing; do not reorder with #1001.
--
-- Safety copy taken first (outside the repo, survives the session):
--   ~/a47-exports/eng708-infographics/content_outputs_infographic_image.csv  (60 rows)
--   ~/a47-exports/eng708-infographics/objects/                               (59 pictures)
-- The rows themselves stay (already `is_current = false` since 20260918_03); only the picture
-- metadata column goes. The `infographics` storage bucket and its 59 objects are removed by the
-- hand-run companion `supabase/infrastructure/20260919_drop_infographics_bucket.sql` — bucket
-- DDL cannot live here because the real-Postgres replay harness carries only the public schema.
--
-- Post-baseline delta: `supabase/baseline/0001_public_schema.sql` still CREATEs the column
-- (L2274 + its COMMENT), so fresh-replay needs this file to drop it too or the test schema
-- diverges from prod. Idempotent (`IF EXISTS`), so a replay against a later baseline that
-- already lacks the column is a harmless no-op.
--
-- Irreversible by design (Andre, 2026-09-18: "delete the data too").

BEGIN;

ALTER TABLE public.content_outputs DROP COLUMN IF EXISTS infographic_image;

COMMIT;

-- Verify (run against BOTH databases; expected: 0 rows):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'content_outputs' AND column_name = 'infographic_image';
