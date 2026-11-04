-- ENG-1893 — a carousel look copied from an example in chat is a one-off style set.
--
-- "Break down <video> into a carousel in the style of <Instagram carousel>": the chat saves the
-- example's slides as a style set so the photo desk and the brand colours work as they do for any
-- set, but the set is for that piece only. It is marked `origin = 'chat_reference'` (the reel
-- precedent: `brand_reel_styles.origin = 'chat_reference'`, 20261022_01) and left out of
-- `brand_style_sets`, so the Styles gallery, the Auto matcher and the agent's style list never offer
-- it. Saving it later (a separate change) moves the row to an ordinary origin.
--
-- Why the origin and not a new column: `origin` already says how a set came to be, the app reads
-- it everywhere it reads a set, and a carousel set has no status column to mirror the reel rule's
-- `status = 'confirmed'`. One widened CHECK, one WHERE line, no backfill: no existing row has the
-- new value. Not billing. Idempotent: safe on staging and production in either order.

BEGIN;

-- The check was replaced by name in 20261022_01; drop whichever constraint guards `origin`.
DO $$
DECLARE
  existing text;
BEGIN
  FOR existing IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.brand_kit_reference_sets'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%origin%'
       AND pg_get_constraintdef(c.oid) ILIKE '%upload%'
  LOOP
    EXECUTE format('ALTER TABLE public.brand_kit_reference_sets DROP CONSTRAINT %I', existing);
  END LOOP;
END $$;

ALTER TABLE public.brand_kit_reference_sets
  ADD CONSTRAINT brand_kit_reference_sets_origin_check
  CHECK (origin IN ('upload', 'instagram_post', 'instagram_carousel', 'generated', 'chat_reference'));

-- Same view as 20261025_01, with the one-off carousel sets left out (the first branch's WHERE).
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
WHERE s.origin IS DISTINCT FROM 'chat_reference'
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
  'ENG-1540 / ENG-1546 / ENG-1893: one brand''s carousel sets and video kits, with the default flag and cover path, for the gallery and the matcher. One-off looks copied in chat (origin chat_reference, not saved) are left out.';

COMMIT;
