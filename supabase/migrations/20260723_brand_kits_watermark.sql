-- Per-client story-image watermark settings ("Show watermark on source images"), ported from
-- NewsroomOS client settings. Stored as jsonb on the workspace's linked brand_kit (referenced via
-- client_workspaces.brand_kit_id), exactly like brand_kits.video_config.
--
-- Shape (all optional; a partial override of DEFAULT_WATERMARK in src/lib/brand/watermark-defaults.ts):
--   { "enabled": true, "text": "South Asian Desk",
--     "barColor": "#ffffff", "barOpacity": 0.85, "textColor": "#626060" }
--
-- Read by loadWatermarkOverrides() and applied centrally by applyHeroWatermark() to EVERY story hero
-- (real source photo AND AI-generated); written by POST /api/w/[workspaceId]/brand-kit.
-- NULL / absent → the hero uses DEFAULT_WATERMARK + masthead name.

ALTER TABLE brand_kits
  ADD COLUMN IF NOT EXISTS watermark jsonb;

COMMENT ON COLUMN brand_kits.watermark IS
  'Story-image watermark settings (enabled, text, barColor, barOpacity, textColor). Applied by applyHeroWatermark to every hero; NULL = defaults.';
