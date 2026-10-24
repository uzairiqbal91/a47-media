-- ENG-1546 — one default style set per brand, and the gallery cover.
--
-- `topic_tags` already exists on both tables (20261022_01). This adds only what was missing:
-- `is_style_default`, one true per workspace across carousel sets and video kits, and a cover
-- path on the gallery view. It does not touch billing.
--
-- Not applied by the agent that added this file.

BEGIN;

ALTER TABLE public.brand_kit_reference_sets
  ADD COLUMN IF NOT EXISTS is_style_default boolean NOT NULL DEFAULT false;

ALTER TABLE public.brand_reel_styles
  ADD COLUMN IF NOT EXISTS is_style_default boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.brand_kit_reference_sets.is_style_default IS
  'ENG-1546: the brand''s default style set when a story matches no tag. At most one true per workspace, shared with brand_reel_styles.';

COMMENT ON COLUMN public.brand_reel_styles.is_style_default IS
  'ENG-1546: the brand''s default style set when a story matches no tag. Distinct from is_default (the confirmed reel recipe) and is_kit_default (the video kit).';

-- One true across both tables. A partial unique index cannot span them.
CREATE OR REPLACE FUNCTION public.brand_style_sets_one_default()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.is_style_default IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  UPDATE public.brand_kit_reference_sets
     SET is_style_default = false
   WHERE client_workspace_id = NEW.client_workspace_id
     AND is_style_default
     AND id IS DISTINCT FROM NEW.id;
  UPDATE public.brand_reel_styles
     SET is_style_default = false
   WHERE client_workspace_id = NEW.client_workspace_id
     AND is_style_default
     AND id IS DISTINCT FROM NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS brand_kit_reference_sets_one_style_default ON public.brand_kit_reference_sets;
CREATE TRIGGER brand_kit_reference_sets_one_style_default
  BEFORE INSERT OR UPDATE OF is_style_default
  ON public.brand_kit_reference_sets
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_sets_one_default();

DROP TRIGGER IF EXISTS brand_reel_styles_one_style_default ON public.brand_reel_styles;
CREATE TRIGGER brand_reel_styles_one_style_default
  BEFORE INSERT OR UPDATE OF is_style_default
  ON public.brand_reel_styles
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_sets_one_default();

REVOKE ALL ON FUNCTION public.brand_style_sets_one_default() FROM PUBLIC, anon, authenticated;
-- The trigger runs as the writer. Service role is the only writer; it still needs EXECUTE
-- after the PUBLIC grant is taken away.
GRANT EXECUTE ON FUNCTION public.brand_style_sets_one_default() TO service_role;

-- A workspace that already has sets and no default keeps the earliest carousel set, else the
-- earliest video kit. New brands get their default when someone marks one.
WITH first_set AS (
  SELECT DISTINCT ON (client_workspace_id) id
    FROM public.brand_kit_reference_sets
   ORDER BY client_workspace_id, created_at ASC
)
UPDATE public.brand_kit_reference_sets AS s
   SET is_style_default = true
  FROM first_set
 WHERE s.id = first_set.id
   AND NOT EXISTS (
     SELECT 1 FROM public.brand_kit_reference_sets d
      WHERE d.client_workspace_id = s.client_workspace_id AND d.is_style_default
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.brand_reel_styles r
      WHERE r.client_workspace_id = s.client_workspace_id AND r.is_style_default
   );

WITH first_reel AS (
  SELECT DISTINCT ON (client_workspace_id) id
    FROM public.brand_reel_styles
   ORDER BY client_workspace_id, created_at ASC
)
UPDATE public.brand_reel_styles AS r
   SET is_style_default = true
  FROM first_reel
 WHERE r.id = first_reel.id
   AND NOT EXISTS (
     SELECT 1 FROM public.brand_kit_reference_sets s
      WHERE s.client_workspace_id = r.client_workspace_id AND s.is_style_default
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.brand_reel_styles d
      WHERE d.client_workspace_id = r.client_workspace_id AND d.is_style_default
   );

-- Same rows as 20261022_01, plus the default flag and the cover path at the end
-- (CREATE OR REPLACE VIEW may only add columns).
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
     ORDER BY (i.role = 'cover') DESC, i.position ASC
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
     ORDER BY (elem->>'label' = 'cover') DESC, t.ord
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
