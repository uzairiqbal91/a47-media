-- ENG-705, review of 20260917_03: the strip ran on every write of `brand_kits.visual_identity` and
-- compared `a.id::text = e` — a cast on the indexed column, so each selected id cost a full scan of
-- `brand_kit_assets` (a thousand rows today, growing with every scrape). Compare on the key instead,
-- with the text guarded before it is cast (CASE fixes the evaluation order; a malformed id simply
-- matches nothing and is stripped as missing). Same result, one index probe per id.
--
-- And the delete trigger becomes statement-level: `removeSource` deletes hundreds of rows in one
-- statement, and one kit touch per distinct kit is the work, not one per row.

BEGIN;

CREATE OR REPLACE FUNCTION public.strip_unusable_style_references(vi jsonb)
RETURNS jsonb AS $$
DECLARE
  selected   jsonb := vi->'style_reference_asset_ids';
  kept_ids   jsonb;
  kept_roles jsonb;
BEGIN
  IF vi IS NULL OR jsonb_typeof(selected) <> 'array' THEN
    RETURN vi;
  END IF;

  -- A picture stays selected only while its row exists and its eye is not off (NULL = unscored,
  -- still usable — the read gate fails open on NULL and so does this). ORDER BY ordinality: the
  -- selection's order IS the carousel's slide order, and an aggregate keeps no order on its own.
  SELECT coalesce(jsonb_agg(e ORDER BY ord), '[]'::jsonb) INTO kept_ids
    FROM jsonb_array_elements_text(selected) WITH ORDINALITY AS t(e, ord)
   WHERE EXISTS (SELECT 1 FROM public.brand_kit_assets a
                  WHERE a.id = (CASE WHEN e ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN e::uuid END)
                    AND a.is_usable IS DISTINCT FROM false);

  IF jsonb_array_length(kept_ids) = jsonb_array_length(selected) THEN
    RETURN vi;  -- nothing to strip: the write goes through untouched
  END IF;

  SELECT coalesce(jsonb_agg(r ORDER BY ord), '[]'::jsonb) INTO kept_roles
    FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(vi->'style_reference_assignments') = 'array'
                THEN vi->'style_reference_assignments' ELSE '[]'::jsonb END) WITH ORDINALITY AS t(r, ord)
   WHERE kept_ids ? (r->>'asset_id');

  IF jsonb_array_length(kept_ids) > 0 AND vi ? 'style_reference_kind' THEN
    RETURN (vi - 'carousel_style_profile' - 'style_reference_assignments')
        || jsonb_build_object('style_reference_asset_ids', kept_ids, 'style_reference_complete', false)
        || CASE WHEN jsonb_array_length(kept_roles) > 0
                THEN jsonb_build_object('style_reference_assignments', kept_roles)
                ELSE '{}'::jsonb END;
  END IF;

  RETURN vi - 'carousel_style_profile' - 'style_reference_slide_count' - 'style_reference_complete'
            - 'style_reference_kind' - 'style_reference_asset_ids' - 'style_reference_assignments';
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

-- One touch per kit that names a deleted picture, however many rows the statement removed.
CREATE OR REPLACE FUNCTION public.brand_kit_assets_prune_style_references_after_delete()
RETURNS trigger AS $$
BEGIN
  UPDATE public.brand_kits bk
     SET visual_identity = bk.visual_identity,
         updated_at = now()
   WHERE bk.id IN (SELECT DISTINCT g.brand_kit_id FROM gone g)
     AND jsonb_typeof(bk.visual_identity->'style_reference_asset_ids') = 'array'
     AND EXISTS (SELECT 1 FROM gone g WHERE (bk.visual_identity->'style_reference_asset_ids') ? g.id::text);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this project; keep both out of the
-- Data API (supabase-secdef-default-privileges).
REVOKE ALL ON FUNCTION public.strip_unusable_style_references(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.brand_kit_assets_prune_style_references_after_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.strip_unusable_style_references(jsonb) TO service_role;

DROP TRIGGER IF EXISTS brand_kit_assets_prune_style_references_on_delete ON public.brand_kit_assets;
CREATE TRIGGER brand_kit_assets_prune_style_references_on_delete
  AFTER DELETE ON public.brand_kit_assets
  REFERENCING OLD TABLE AS gone
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.brand_kit_assets_prune_style_references_after_delete();

COMMIT;
