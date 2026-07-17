-- Agent-native video (Phase 1a · U1) — per-workspace video defaults on the brand kit.
--
-- APPLIED TO PROD 2026-07-18 via MCP apply_migration (operator-authorized). This file is the record.
--
-- The agent's `generate_video` tool reads presenter/voice/style/aspect/model defaults through
-- `loadBrandIdentity` (→ `identity.video`). These are a property of the CLIENT's brand, one per
-- workspace's brand kit, so they live on `brand_kits`, next to colors/guidelines/visual_identity.
-- Shape is owned by `src/lib/brand/video-config.ts` (`resolveVideoConfig` is null-safe: every field
-- is optional and falls back to a native default), so no CHECK constraint is imposed here — the read
-- layer, not the column, is the contract.
--
-- Additive and defaulted: nothing read it before the U1 code, so applying it ahead of that code is
-- safe. Adding a column to an EXISTING table inherits that table's grants — no grant footer is needed,
-- and because it is not a new table the `ALTER DEFAULT PRIVILEGES` / TRUNCATE footgun does not apply.

ALTER TABLE public.brand_kits
  ADD COLUMN IF NOT EXISTS video_config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Verify (expect one row: video_config | jsonb | NO | '{}'::jsonb):
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='brand_kits' AND column_name='video_config';
