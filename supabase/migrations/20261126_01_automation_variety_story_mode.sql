-- ENG-2396 / ENG-2397 — documentary only. Do not apply for schema change.
--
-- Variety lives in automations.selection_criteria.variety (boolean JSON key).
-- Story video is automations.output_type = 'story' (existing text column; no new enum).
-- Story videos store template/style/duration in the existing ad_* columns; ad_product_url stays null.
-- No ALTER TABLE. Apply is a no-op so staging/prod stay aligned with the code comments.

SELECT 1;
