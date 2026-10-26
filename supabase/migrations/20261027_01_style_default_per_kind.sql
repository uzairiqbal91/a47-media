-- ENG-1708 — one default style set per KIND, not one per brand.
--
-- 20261024_01 kept one `is_style_default` across carousel sets and video looks, so choosing a
-- carousel style took the default off the brand's reel look, and the other way round. Fish's
-- Styles screen (ENG-1560) shows three defaults side by side: image carousels, video carousels and
-- reels. Each kind now keeps its own:
--
--   image carousels  brand_kit_reference_sets, one per workspace. The same set as the brand's
--                    chosen style (`visual_identity.style_reference_set_id`, ENG-1653).
--   video carousels  brand_reel_styles with format 'carousel', one per workspace.
--   reels            brand_reel_styles with format 'reel', one per workspace.
--
-- For video looks `is_style_default` mirrors `is_kit_default` (the look the renderer uses): a
-- trigger copies it on every write, and `setVideoKitDefault` / `clearVideoKitDefault` write both.
--
-- No billing. Data: a carousel set is the default exactly when it is the chosen style; a video look
-- exactly when it is its format's kit default. On staging (27 Oct) that changed one row.

BEGIN;

CREATE OR REPLACE FUNCTION public.brand_style_sets_one_default()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.is_style_default IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'brand_kit_reference_sets' THEN
    UPDATE public.brand_kit_reference_sets
       SET is_style_default = false
     WHERE client_workspace_id = NEW.client_workspace_id
       AND is_style_default
       AND id IS DISTINCT FROM NEW.id;
  ELSE
    -- Video carousels and reels both live here; the format tells them apart.
    UPDATE public.brand_reel_styles
       SET is_style_default = false
     WHERE client_workspace_id = NEW.client_workspace_id
       AND format IS NOT DISTINCT FROM NEW.format
       AND is_style_default
       AND id IS DISTINCT FROM NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.brand_style_sets_one_default() IS
  'ENG-1708: at most one is_style_default per kind: per workspace among carousel sets, and per workspace and format among video looks.';

-- The trigger also has to fire when a look changes format.
DROP TRIGGER IF EXISTS brand_reel_styles_one_style_default ON public.brand_reel_styles;
CREATE TRIGGER brand_reel_styles_one_style_default
  BEFORE INSERT OR UPDATE OF is_style_default, format
  ON public.brand_reel_styles
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_sets_one_default();

-- A video look's style default IS its kit default. Any write of is_kit_default (including the
-- code still live before this release, which writes only that column) carries the flag with it, so
-- the two cannot drift between this migration and the code that writes both.
CREATE OR REPLACE FUNCTION public.brand_reel_styles_mirror_kit_default()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.is_style_default := COALESCE(NEW.is_kit_default, false);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.brand_reel_styles_mirror_kit_default() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.brand_reel_styles_mirror_kit_default() TO service_role;

DROP TRIGGER IF EXISTS brand_reel_styles_kit_default_mirror ON public.brand_reel_styles;
CREATE TRIGGER brand_reel_styles_kit_default_mirror
  BEFORE INSERT OR UPDATE OF is_kit_default
  ON public.brand_reel_styles
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_reel_styles_mirror_kit_default();

COMMENT ON COLUMN public.brand_kit_reference_sets.is_style_default IS
  'ENG-1708: the default image carousel set when a story matches no tag. At most one per workspace; the same set as visual_identity.style_reference_set_id.';

COMMENT ON COLUMN public.brand_reel_styles.is_style_default IS
  'ENG-1708: the default look for this format (reel or video carousel) when a story matches no tag. At most one per workspace and format; mirrors is_kit_default.';

-- Data. Clears first, so the trigger never sees two defaults of one kind.
UPDATE public.brand_kit_reference_sets AS s
   SET is_style_default = false
  FROM public.brand_kits k
 WHERE k.client_workspace_id = s.client_workspace_id
   AND s.is_style_default
   AND s.id::text IS DISTINCT FROM k.visual_identity->>'style_reference_set_id';

UPDATE public.brand_kit_reference_sets AS s
   SET is_style_default = false
 WHERE s.is_style_default
   AND NOT EXISTS (SELECT 1 FROM public.brand_kits k WHERE k.client_workspace_id = s.client_workspace_id);

UPDATE public.brand_kit_reference_sets AS s
   SET is_style_default = true
  FROM public.brand_kits k
 WHERE k.client_workspace_id = s.client_workspace_id
   AND NOT s.is_style_default
   AND s.id::text = k.visual_identity->>'style_reference_set_id';

UPDATE public.brand_reel_styles
   SET is_style_default = false
 WHERE is_style_default
   AND NOT is_kit_default;

UPDATE public.brand_reel_styles
   SET is_style_default = true
 WHERE is_kit_default
   AND NOT is_style_default;

COMMIT;
