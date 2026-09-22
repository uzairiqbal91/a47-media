-- ENG-785 — reference SETS: a named, ordered collection of brand reference pictures that can be
-- the chosen style. Inside a set: one optional Cover, one optional Ending, and as many middle
-- content slides as the person wants, in a drag order that IS the slide order.
--
-- ─── Why a table, and not more keys on `visual_identity` ───
--
-- Today a carousel is grouped at READ time from `brand_kit_asset_sources` (slide_index /
-- slide_count) and an upload is a loose single (`ingest_run_id IS NULL`). Neither has a name, an
-- order a person can change, or a role. The style selection on the kit (`style_reference_*`) is a
-- flat list of ids with, for `multi_seed_set`, exactly one picture per role. A set is the thing
-- the person edits; the kit's selection is DERIVED from it — by the database, below — so a
-- reorder, a role change, a slide switched off, or the set going away can never leave the
-- selection describing a set that no longer looks like that.
--
-- ─── The derivation rule (extends 20260917_03 / _04) ───
--
-- `strip_unusable_style_references` already runs on every write of `brand_kits.visual_identity`.
-- For a selection whose kind is `reference_set` it now REPLACES the id list, the roles, the slide
-- count and the set name with what the set's rows say: enabled items whose picture exists, is an
-- image, and is not switched off, in position order; Cover/Ending where set, everything else
-- `content`; count = that many; complete = true (a missing Cover or Ending is optional, with a
-- brand-safe fallback, not an incompleteness). A set with nothing left, or a set that is gone, is
-- no selection at all. The cached `carousel_style_profile` goes only when the PICTURES change —
-- a rename keeps it.
--
-- Three new touch triggers make that run when the set moves: items inserted / updated / deleted
-- (statement-level, one touch per kit however many rows a reorder wrote), a set renamed, a set
-- deleted. The existing asset triggers (eye off, row gone) still touch the kit by picture id.

BEGIN;

-- ─── Tables ───

CREATE TABLE IF NOT EXISTS public.brand_kit_reference_sets (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_kit_id        uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  name                text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  -- upload: files a person picked together; instagram_post: one pasted post link (ENG-787);
  -- instagram_carousel: a scraped carousel the person edited, so it became a set (materialised).
  origin              text NOT NULL CHECK (origin IN ('upload', 'instagram_post', 'instagram_carousel')),
  source_post_url     text,
  ingest_run_id       uuid REFERENCES public.brand_kit_ingest_runs(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS brand_kit_reference_sets_workspace_idx
  ON public.brand_kit_reference_sets (client_workspace_id);

-- One set per post in a kit: pasting the same link twice, or editing the same scraped carousel
-- twice, finds the set that exists instead of making a second.
CREATE UNIQUE INDEX IF NOT EXISTS brand_kit_reference_sets_post_uidx
  ON public.brand_kit_reference_sets (brand_kit_id, source_post_url)
  WHERE source_post_url IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.brand_kit_reference_set_items (
  set_id               uuid NOT NULL REFERENCES public.brand_kit_reference_sets(id) ON DELETE CASCADE,
  asset_id             uuid NOT NULL REFERENCES public.brand_kit_assets(id) ON DELETE CASCADE,
  position             integer NOT NULL CHECK (position >= 0),
  role                 text CHECK (role IN ('cover', 'closing')),
  enabled              boolean NOT NULL DEFAULT true,
  -- ENG-788: the grader had switched this picture off before it joined a set; joining put it back
  -- on. Recorded so the screen can say so.
  restored_from_grader boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (set_id, asset_id),
  -- DEFERRABLE so a reorder written as ONE statement (`brand_kit_reference_set_reorder` below) is
  -- checked when the statement ends, not row by row — a swap of two positions would otherwise
  -- fail halfway through.
  CONSTRAINT brand_kit_reference_set_items_position_key UNIQUE (set_id, position) DEFERRABLE INITIALLY IMMEDIATE
);

-- One Cover and one Ending per set.
CREATE UNIQUE INDEX IF NOT EXISTS brand_kit_reference_set_items_role_uidx
  ON public.brand_kit_reference_set_items (set_id, role)
  WHERE role IS NOT NULL;

CREATE INDEX IF NOT EXISTS brand_kit_reference_set_items_asset_idx
  ON public.brand_kit_reference_set_items (asset_id);

-- ─── RLS: same shape as brand_kit_assets — staff read, every write is the service role ───

ALTER TABLE public.brand_kit_reference_sets      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brand_kit_reference_set_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_kit_reference_sets_staff_select ON public.brand_kit_reference_sets;
CREATE POLICY brand_kit_reference_sets_staff_select
  ON public.brand_kit_reference_sets FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS brand_kit_reference_set_items_staff_select ON public.brand_kit_reference_set_items;
CREATE POLICY brand_kit_reference_set_items_staff_select
  ON public.brand_kit_reference_set_items FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- Revoke to zero, then grant back exactly SELECT (the default-privileges footgun the 20260715
-- migration documents: TRUNCATE is not subject to RLS).
REVOKE ALL ON public.brand_kit_reference_sets      FROM anon, authenticated;
REVOKE ALL ON public.brand_kit_reference_set_items FROM anon, authenticated;
GRANT SELECT ON public.brand_kit_reference_sets      TO authenticated;
GRANT SELECT ON public.brand_kit_reference_set_items TO authenticated;

-- ─── Reorder in one statement ───
--
-- `p_asset_ids` must be exactly the set's items, each once. Positions become the array's order.
CREATE OR REPLACE FUNCTION public.brand_kit_reference_set_reorder(p_set_id uuid, p_asset_ids uuid[])
RETURNS integer AS $$
DECLARE
  n_items   integer;
  n_given   integer := coalesce(array_length(p_asset_ids, 1), 0);
  n_matched integer;
BEGIN
  SELECT count(*) INTO n_items FROM public.brand_kit_reference_set_items WHERE set_id = p_set_id;
  SELECT count(DISTINCT a) INTO n_matched
    FROM unnest(p_asset_ids) AS a
   WHERE EXISTS (SELECT 1 FROM public.brand_kit_reference_set_items i WHERE i.set_id = p_set_id AND i.asset_id = a);
  IF n_given <> n_items OR n_matched <> n_items OR n_matched <> n_given THEN
    RAISE EXCEPTION 'reference set reorder: the ids must be exactly the set''s % item(s), each once (got % ids, % matched)', n_items, n_given, n_matched
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.brand_kit_reference_set_items i
     SET position = o.ord - 1
    FROM unnest(p_asset_ids) WITH ORDINALITY AS o(asset_id, ord)
   WHERE i.set_id = p_set_id AND i.asset_id = o.asset_id;
  UPDATE public.brand_kit_reference_sets SET updated_at = now() WHERE id = p_set_id;
  RETURN n_items;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.brand_kit_reference_set_reorder(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.brand_kit_reference_set_reorder(uuid, uuid[]) TO service_role;

-- ─── The strip / derive rule ───

CREATE OR REPLACE FUNCTION public.strip_unusable_style_references(vi jsonb)
RETURNS jsonb AS $$
DECLARE
  selected   jsonb := vi->'style_reference_asset_ids';
  kept_ids   jsonb;
  kept_roles jsonb;
  set_key    text;
  set_uuid   uuid;
  set_name   text;
  set_ids    jsonb;
  set_roles  jsonb;
  set_count  integer;
BEGIN
  IF vi IS NULL THEN
    RETURN vi;
  END IF;

  -- ENG-785: a set-backed selection is what the set's rows say, whatever a writer carried in.
  IF vi->>'style_reference_kind' = 'reference_set' THEN
    set_key  := vi->>'style_reference_set_id';
    set_uuid := CASE WHEN set_key ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN set_key::uuid END;
    SELECT s.name INTO set_name FROM public.brand_kit_reference_sets s WHERE s.id = set_uuid;

    IF set_name IS NOT NULL THEN
      SELECT coalesce(jsonb_agg(to_jsonb(i.asset_id::text) ORDER BY i.position, i.asset_id), '[]'::jsonb),
             coalesce(jsonb_agg(jsonb_build_object('asset_id', i.asset_id::text, 'slide_class', coalesce(i.role, 'content'))
                                ORDER BY i.position, i.asset_id), '[]'::jsonb),
             count(*)
        INTO set_ids, set_roles, set_count
        FROM public.brand_kit_reference_set_items i
        JOIN public.brand_kit_assets a ON a.id = i.asset_id
       WHERE i.set_id = set_uuid
         AND i.enabled
         AND a.kind = 'image'
         AND a.is_usable IS DISTINCT FROM false;
    END IF;

    IF set_name IS NULL OR set_count = 0 THEN
      -- The set is gone, or has no slide left that can be a style: no selection at all.
      RETURN vi - 'carousel_style_profile' - 'style_reference_slide_count' - 'style_reference_complete'
                - 'style_reference_kind' - 'style_reference_asset_ids' - 'style_reference_assignments'
                - 'style_reference_set_id' - 'style_reference_set_name';
    END IF;

    IF vi->'style_reference_asset_ids' = set_ids
       AND vi->'style_reference_assignments' = set_roles
       AND vi->'style_reference_slide_count' = to_jsonb(set_count)
       AND vi->'style_reference_complete' = 'true'::jsonb THEN
      -- Same pictures, same roles: the cached analysis still describes this selection. Only the
      -- name is refreshed.
      RETURN vi || jsonb_build_object('style_reference_set_name', set_name);
    END IF;

    RETURN (vi - 'carousel_style_profile')
        || jsonb_build_object(
             'style_reference_asset_ids',   set_ids,
             'style_reference_assignments', set_roles,
             'style_reference_slide_count', set_count,
             'style_reference_complete',    true,
             'style_reference_set_name',    set_name);
  END IF;

  -- ─── Every other kind: 20260917_04 as it was ───
  IF jsonb_typeof(selected) IS DISTINCT FROM 'array' THEN
    RETURN vi;
  END IF;

  SELECT coalesce(jsonb_agg(e ORDER BY ord), '[]'::jsonb) INTO kept_ids
    FROM jsonb_array_elements_text(selected) WITH ORDINALITY AS t(e, ord)
   WHERE EXISTS (SELECT 1 FROM public.brand_kit_assets a
                  WHERE a.id = (CASE WHEN e ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN e::uuid END)
                    AND a.is_usable IS DISTINCT FROM false);

  IF jsonb_array_length(kept_ids) = jsonb_array_length(selected) THEN
    RETURN vi;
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
  'ENG-705 + ENG-785: a brand kit visual_identity with its style selection made honest — a reference_set selection re-derived from the set''s rows (enabled, existing, not switched off, in position order; empty or missing set → no selection); every other kind has switched-off or missing pictures taken out (kind kept, marked incomplete; empty or kind-less → no selection). Applied by trigger on every write of brand_kits.visual_identity.';

-- ─── Touch the kit when the set moves ───

CREATE OR REPLACE FUNCTION public.brand_kit_reference_set_items_touch_kits()
RETURNS trigger AS $$
DECLARE
  touched uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT set_id) INTO touched FROM changed_new;
  ELSIF TG_OP = 'UPDATE' THEN
    SELECT array_agg(DISTINCT set_id) INTO touched
      FROM (SELECT set_id FROM changed_new UNION SELECT set_id FROM changed_old) u;
  ELSE
    SELECT array_agg(DISTINCT set_id) INTO touched FROM changed_old;
  END IF;
  IF touched IS NULL THEN RETURN NULL; END IF;
  UPDATE public.brand_kits bk
     SET visual_identity = bk.visual_identity,
         updated_at = now()
   WHERE bk.visual_identity->>'style_reference_kind' = 'reference_set'
     AND bk.visual_identity->>'style_reference_set_id' = ANY (SELECT s::text FROM unnest(touched) s);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.brand_kit_reference_sets_touch_kit()
RETURNS trigger AS $$
DECLARE
  set_row public.brand_kit_reference_sets;
BEGIN
  IF TG_OP = 'DELETE' THEN set_row := OLD; ELSE set_row := NEW; END IF;
  UPDATE public.brand_kits bk
     SET visual_identity = bk.visual_identity,
         updated_at = now()
   WHERE bk.id = set_row.brand_kit_id
     AND bk.visual_identity->>'style_reference_kind' = 'reference_set'
     AND bk.visual_identity->>'style_reference_set_id' = set_row.id::text;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this project; keep them out of the
-- Data API (supabase-secdef-default-privileges).
REVOKE ALL ON FUNCTION public.strip_unusable_style_references(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.brand_kit_reference_set_items_touch_kits() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.brand_kit_reference_sets_touch_kit() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.strip_unusable_style_references(jsonb) TO service_role;

DROP TRIGGER IF EXISTS brand_kit_reference_set_items_touch_kits_on_insert ON public.brand_kit_reference_set_items;
CREATE TRIGGER brand_kit_reference_set_items_touch_kits_on_insert
  AFTER INSERT ON public.brand_kit_reference_set_items
  REFERENCING NEW TABLE AS changed_new
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.brand_kit_reference_set_items_touch_kits();

DROP TRIGGER IF EXISTS brand_kit_reference_set_items_touch_kits_on_update ON public.brand_kit_reference_set_items;
CREATE TRIGGER brand_kit_reference_set_items_touch_kits_on_update
  AFTER UPDATE ON public.brand_kit_reference_set_items
  REFERENCING OLD TABLE AS changed_old NEW TABLE AS changed_new
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.brand_kit_reference_set_items_touch_kits();

DROP TRIGGER IF EXISTS brand_kit_reference_set_items_touch_kits_on_delete ON public.brand_kit_reference_set_items;
CREATE TRIGGER brand_kit_reference_set_items_touch_kits_on_delete
  AFTER DELETE ON public.brand_kit_reference_set_items
  REFERENCING OLD TABLE AS changed_old
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.brand_kit_reference_set_items_touch_kits();

DROP TRIGGER IF EXISTS brand_kit_reference_sets_touch_kit_on_change ON public.brand_kit_reference_sets;
CREATE TRIGGER brand_kit_reference_sets_touch_kit_on_change
  AFTER UPDATE OF name OR DELETE ON public.brand_kit_reference_sets
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_kit_reference_sets_touch_kit();

COMMIT;

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT to_regclass('public.brand_kit_reference_sets'), to_regclass('public.brand_kit_reference_set_items');
--   SELECT tgname FROM pg_trigger WHERE tgrelid IN ('public.brand_kit_reference_set_items'::regclass, 'public.brand_kit_reference_sets'::regclass) AND NOT tgisinternal;
--   -- expected: three items triggers + brand_kit_reference_sets_touch_kit_on_change
--   SELECT proacl FROM pg_proc WHERE proname IN ('brand_kit_reference_set_reorder', 'brand_kit_reference_set_items_touch_kits', 'brand_kit_reference_sets_touch_kit');
--   -- expected: no anon / authenticated entry on any of them
--   SELECT count(*) FROM brand_kits WHERE visual_identity->>'style_reference_kind' = 'reference_set';
--   -- expected: 0 on the day it is applied (no writer yet)
