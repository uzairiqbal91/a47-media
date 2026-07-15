-- Stage 2b · Store a brand's extracted visual identity on its brand kit.
--
-- APPLIED TO PROD 2026-07-15 (R-S1: DDL lands before the code merges). This file is the record.
--
-- The scrape (Apify → mirror) now also READS the mirrored images through a vision model
-- (`extractVisualIdentity`) into a structured identity — palette, typography, composition, mood,
-- subjects, photography style — which the guideline generator can later draft from. A brand's
-- visual identity is a property of the brand, one per client, updated as we scrape it, so it lives
-- on `brand_kits`, not per ingest run.
--
-- Additive and nullable: nothing read it before the Stage 2b code, so applying it ahead of that
-- code is safe. Adding a column to an EXISTING table inherits that table's grants — no grant footer
-- is needed, and because it is not a new table the `ALTER DEFAULT PRIVILEGES` / TRUNCATE footgun
-- does not apply here.

ALTER TABLE public.brand_kits ADD COLUMN IF NOT EXISTS visual_identity jsonb;

-- Verify (expect one row: visual_identity | jsonb | YES):
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='brand_kits' AND column_name='visual_identity';
