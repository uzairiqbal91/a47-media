-- ENG-1656 — the gallery cover is the slide marked Cover.
--
-- 20261024_01 sorted `(role = 'cover') DESC`. A slide with no role compares as NULL, and DESC puts
-- NULL first, so every set with a Cover showed an unassigned slide instead (45 sets on production).
-- Same view, NULLS LAST on both cover picks. No column changes, no billing.

BEGIN;

CREATE OR REPLACE VIEW public.brand_style_sets
WITH (security_invoker = true) AS
SELECT
  s.id,
  s.client_workspace_id,
  s.brand_kit_id,
  'carousel'::text AS medium,
  COALESCE(g.kind, 'image_carousel') AS kind,
  s.name,
  s.origin,
  s.topic_tags,
  s.generated_variation_id,
  s.style_profile,
  NULL::text AS format,
  NULL::text AS status,
  s.created_at,
  s.updated_at,
  s.is_style_default,
  (
    SELECT a.storage_path
      FROM public.brand_kit_reference_set_items i
      JOIN public.brand_kit_assets a ON a.id = i.asset_id
     WHERE i.set_id = s.id
       AND i.enabled
     ORDER BY (i.role = 'cover') DESC NULLS LAST, i.position ASC
     LIMIT 1
  ) AS cover_path
FROM public.brand_kit_reference_sets s
LEFT JOIN public.brand_style_variations v ON v.id = s.generated_variation_id
LEFT JOIN public.brand_style_generations g ON g.id = v.generation_id
UNION ALL
SELECT
  r.id,
  r.client_workspace_id,
  COALESCE(g.brand_kit_id, bk.id) AS brand_kit_id,
  'video'::text AS medium,
  COALESCE(g.kind, CASE WHEN r.format = 'reel' THEN 'reel' ELSE 'video_carousel' END) AS kind,
  r.name,
  COALESCE(r.origin, 'learned') AS origin,
  r.topic_tags,
  r.generated_variation_id,
  r.style_profile,
  r.format,
  r.status,
  r.created_at,
  r.updated_at,
  r.is_style_default,
  (
    SELECT elem->>'path'
      FROM jsonb_array_elements(COALESCE(v.preview_paths, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord)
     WHERE jsonb_typeof(elem) = 'object'
     ORDER BY (elem->>'label' = 'cover') DESC NULLS LAST, t.ord
     LIMIT 1
  ) AS cover_path
FROM public.brand_reel_styles r
LEFT JOIN public.brand_style_variations v ON v.id = r.generated_variation_id
LEFT JOIN public.brand_style_generations g ON g.id = v.generation_id
LEFT JOIN public.brand_kits bk ON bk.client_workspace_id = r.client_workspace_id
WHERE (
  r.kit IS NOT NULL
  AND (r.origin IS DISTINCT FROM 'chat_reference' OR r.status = 'confirmed')
) OR r.origin = 'generated';

COMMENT ON VIEW public.brand_style_sets IS
  'ENG-1540 / ENG-1546: one brand''s carousel sets and video kits, with the default flag and cover path, for the gallery and the matcher.';

COMMIT;
