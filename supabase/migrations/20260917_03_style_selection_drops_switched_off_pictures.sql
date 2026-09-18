-- ENG-705 — a picture switched off for AI cannot sit in a brand kit's style selection or hold a
-- Cover / Content / Ending role. Nor can a picture that no longer exists.
--
-- The rule lives in the DATABASE because `brand_kits.visual_identity` has more writers than one
-- ticket can census: the Look screen's style save and eye toggle, the text-density scorer (webhook,
-- reconcile, upload, the every-minute backlog cron), the three delete paths, the scrape's
-- carry-forward, the profile cache, the website ingest, the reonboarding undo — and whatever comes
-- next. Four review rounds on PR #981 each found another writer that could carry a dropped role
-- back in. A trigger holds for all of them; a guard in each route holds only for that route.
--
-- Two triggers, one rule:
--   1. BEFORE any write of `visual_identity`: strip every selected id whose picture is switched
--      off or gone. Whatever a writer carries forward, it cannot write an off picture in.
--   2. AFTER a picture is switched off or deleted: touch its kit so (1) runs. A flag that lands
--      after a save named the picture is still followed by a prune.
--
-- Same shape as `prune()` in src/lib/ingest/style-reference-roles.ts: what is left is the same
-- selection with a picture missing — it keeps its kind and source slide count and is marked
-- incomplete, and the cached analysis (which described the old selection) goes. Only an empty
-- remainder, or a selection that never declared a kind, becomes no selection at all. A kind-less
-- list of ids is NOT "the default path": every reader treats it as a complete carousel of that
-- many slides.
--
-- The app-level prune stays: it is what names the dropped role in the toggle's response and the
-- cron's record. Under these triggers it is a no-op in the common case and a backstop in none.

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
                  WHERE a.id::text = e AND a.is_usable IS DISTINCT FROM false);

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

COMMENT ON FUNCTION public.strip_unusable_style_references(jsonb) IS
  'ENG-705: a brand kit visual_identity with every switched-off or missing picture taken out of its style selection and roles (kind and slide count kept, marked incomplete; empty or kind-less → no selection). Applied by trigger on every write of brand_kits.visual_identity.';

CREATE OR REPLACE FUNCTION public.brand_kits_strip_unusable_style_references()
RETURNS trigger AS $$
BEGIN
  NEW.visual_identity := public.strip_unusable_style_references(NEW.visual_identity);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.brand_kit_assets_prune_style_references()
RETURNS trigger AS $$
DECLARE
  picture text := coalesce(NEW.id, OLD.id)::text;
  kit     uuid := coalesce(NEW.brand_kit_id, OLD.brand_kit_id);
BEGIN
  -- Rewrite the kit only when it names this picture; the BEFORE trigger above does the stripping.
  UPDATE public.brand_kits
     SET visual_identity = visual_identity,
         updated_at = now()
   WHERE id = kit
     AND jsonb_typeof(visual_identity->'style_reference_asset_ids') = 'array'
     AND (visual_identity->'style_reference_asset_ids') ? picture;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this project; keep all three out of
-- the Data API (supabase-secdef-default-privileges).
REVOKE ALL ON FUNCTION public.strip_unusable_style_references(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.brand_kits_strip_unusable_style_references() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.brand_kit_assets_prune_style_references() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.strip_unusable_style_references(jsonb) TO service_role;

DROP TRIGGER IF EXISTS brand_kits_strip_unusable_style_references ON public.brand_kits;
CREATE TRIGGER brand_kits_strip_unusable_style_references
  BEFORE INSERT OR UPDATE OF visual_identity ON public.brand_kits
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_kits_strip_unusable_style_references();

-- The eye going OFF (from on or unscored), and the row going.
DROP TRIGGER IF EXISTS brand_kit_assets_prune_style_references_on_off ON public.brand_kit_assets;
CREATE TRIGGER brand_kit_assets_prune_style_references_on_off
  AFTER UPDATE OF is_usable ON public.brand_kit_assets
  FOR EACH ROW
  WHEN (NEW.is_usable = false AND OLD.is_usable IS DISTINCT FROM false)
  EXECUTE FUNCTION public.brand_kit_assets_prune_style_references();

DROP TRIGGER IF EXISTS brand_kit_assets_prune_style_references_on_delete ON public.brand_kit_assets;
CREATE TRIGGER brand_kit_assets_prune_style_references_on_delete
  AFTER DELETE ON public.brand_kit_assets
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_kit_assets_prune_style_references();

COMMIT;

-- ─── Backfill (run separately, after checking who it touches) ───
-- Kits written BEFORE the rule may still name an off or deleted picture. A no-op write puts each
-- through the BEFORE trigger. Preview first:
--
--   SELECT w.name, w.is_test, elem AS id,
--          (SELECT a.is_usable FROM brand_kit_assets a WHERE a.id::text = elem) AS eye
--     FROM brand_kits bk JOIN client_workspaces w ON w.id = bk.client_workspace_id,
--          jsonb_array_elements_text(bk.visual_identity->'style_reference_asset_ids') elem
--    WHERE NOT EXISTS (SELECT 1 FROM brand_kit_assets a WHERE a.id::text = elem AND a.is_usable IS DISTINCT FROM false);
--
--   UPDATE brand_kits SET visual_identity = visual_identity
--    WHERE jsonb_typeof(visual_identity->'style_reference_asset_ids') = 'array';
