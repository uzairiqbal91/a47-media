-- ============================================================
-- Paper-Explainer (URL → video) — reel_format + status + source_url
-- Adds the `paper_explainer` reel format and the `awaiting_review` contact-sheet-gate status
-- to ugc_reels, plus a source_url column for URL provenance.
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor (never apply_migration via MCP).
-- Idempotent; safe to re-run. Verified against the live constraints 2026-07-06.
-- Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U1b).
-- ============================================================

-- 1. REQUIRED — allow inserting paper_explainer reels (current CHECK is ugc_ad|faceless only).
ALTER TABLE public.ugc_reels DROP CONSTRAINT IF EXISTS ugc_reels_reel_format_check;
ALTER TABLE public.ugc_reels ADD CONSTRAINT ugc_reels_reel_format_check
  CHECK (reel_format IN ('ugc_ad', 'faceless', 'paper_explainer'));

-- 2. REQUIRED (chosen gate design) — the contact-sheet review pause between stills and Seedance.
ALTER TABLE public.ugc_reels DROP CONSTRAINT IF EXISTS ugc_reels_status_check;
ALTER TABLE public.ugc_reels ADD CONSTRAINT ugc_reels_status_check
  CHECK (status IN ('deriving', 'generating_assets', 'awaiting_review', 'ready', 'failed'));

-- 3. RECOMMENDED — URL provenance / dedup / re-run (the reel's input, not derivable from `script`).
ALTER TABLE public.ugc_reels ADD COLUMN IF NOT EXISTS source_url TEXT;
