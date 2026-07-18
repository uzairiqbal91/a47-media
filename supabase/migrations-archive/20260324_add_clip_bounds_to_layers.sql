-- Add clip_bounds to figma_template_layers for FRAME clipsContent support
-- When a Figma frame clips its children, the frame bounds are stored here
-- so the renderer can clip images/layers to their parent container.
ALTER TABLE figma_template_layers ADD COLUMN IF NOT EXISTS clip_bounds jsonb;
