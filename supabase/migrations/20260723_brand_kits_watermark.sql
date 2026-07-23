-- Per-client source-image watermark settings ("Show watermark on source images"), ported from
-- NewsroomOS client settings. Stored as jsonb on the workspace's linked brand_kit (referenced via
-- client_workspaces.brand_kit_id), exactly like brand_kits.video_config.
--
-- Shape (all optional; a partial override of DEFAULT_WATERMARK in src/lib/content/hero-image.ts):
--   { "enabled": true, "text": "South Asian Desk",
--     "barColor": "#ffffff", "barOpacity": 0.85, "textColor": "#626060" }
--
-- Read by loadWatermarkOverrides() in the source-photo hero path; written by
-- POST /api/w/[workspaceId]/brand-kit. NULL / absent → the hero uses DEFAULT_WATERMARK + masthead name.

ALTER TABLE brand_kits
  ADD COLUMN IF NOT EXISTS watermark jsonb;

COMMENT ON COLUMN brand_kits.watermark IS
  'Source-image watermark settings (enabled, text, barColor, barOpacity, textColor). Consumed by the source-photo hero; NULL = defaults.';
