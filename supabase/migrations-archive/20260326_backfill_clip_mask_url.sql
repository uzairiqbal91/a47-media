-- Backfill clip_mask_url for existing image layers that require input.
-- The asset PNG's alpha channel serves as the clip mask for VPS SmartImageCrop rendering.
-- Only applies to input image layers that have an asset but no clip mask set yet.
UPDATE figma_template_layers
SET clip_mask_url = asset_url
WHERE layer_type = 'image'
  AND requires_input = true
  AND asset_url IS NOT NULL
  AND clip_mask_url IS NULL;
