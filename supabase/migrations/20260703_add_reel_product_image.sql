-- ============================================================
-- UGC Reel Generator — R3: product image (for real-product b-roll)
-- Adds ugc_reels.product_image_url — a user-uploaded product image (or a captured og:image
-- from the product link). When present, b-roll clips animate THIS image (product-in-use)
-- instead of AI-generating a keyframe from text. Plan: docs/plans/2026-07-02-001-...-plan.md (R3).
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor (never apply_migration via MCP).
-- Idempotent; safe to re-run.
-- ============================================================

ALTER TABLE public.ugc_reels
  ADD COLUMN IF NOT EXISTS product_image_url TEXT;
