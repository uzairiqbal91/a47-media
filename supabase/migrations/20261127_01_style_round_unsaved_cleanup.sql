-- ENG-2419 — a style round's unsaved letters are removed 30 days after the round's last activity.
--
-- Andre, 27 Nov: activity is painting, refining, retrying, restoring, saving or opening the round. Rounds
-- that exist when this is applied get the full 30 days from today (the new column is filled with now()).
--
-- The removal is one locked step per round (`clean_up_style_round`). It holds the round's row lock the
-- whole time, and every action on a round first writes `last_touched_at` (`touchStyleRound` in the app),
-- which needs the same lock. So an action either runs before the removal (the round is then fresh and is
-- skipped) or waits for it and finds the letter already removed (and refuses, as for any failed letter).
--
-- What is removed: every version of a letter none of whose versions was ever saved, in a round that is not
-- painting, when no version of the letter is still painting or has a charge moving or being checked. Each
-- version is marked removed (paint state `removed: true`, failed, with the note the Styles screen shows).
-- Of its pictures and files, only what is in the round's own folder and nothing else names is removed:
-- no set item, website or social read, logo, style selection, other version or round, or saved video
-- style. Picture rows are locked first, so nothing can start using one while it is checked.
--
-- Files cannot be deleted from SQL: their paths go to `style_round_file_removals`, and the daily job
-- removes them from storage and then the queue row. A queued path is never named again (its version is
-- removed and cannot be restored, refined, retried or saved), so a late delete cannot break anything.
--
-- Deleting a saved set or video style is activity on its round (trigger below), so the letter it frees
-- gets 30 days of its own.
--
-- Known leftovers (small, follow-up): a picture two rounds share through the sha1 dedupe stays once both
-- are cleaned (it sits in the first round's folder), and a round's example working files (masked/, grey/)
-- are not removed.
--
-- Not a billing migration: no credit, usage, plan or charge column is written.

BEGIN;

-- ─── Last activity ────────────────────────────────────────────────────────────────────────

ALTER TABLE public.brand_style_generations
  ADD COLUMN IF NOT EXISTS last_touched_at timestamptz NOT NULL DEFAULT now();

COMMENT ON COLUMN public.brand_style_generations.last_touched_at IS
  'ENG-2419: the round''s last activity (paint, refine, retry, restore, save, open). Unsaved letters go 30 days after it.';

CREATE INDEX IF NOT EXISTS brand_style_generations_last_touched_idx
  ON public.brand_style_generations (last_touched_at)
  WHERE status <> 'running';

-- A round moving on (painting, finishing, failing, reopening) is activity too.
CREATE OR REPLACE FUNCTION public.brand_style_generations_touch_on_progress()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.inputs IS DISTINCT FROM OLD.inputs THEN
    NEW.last_touched_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS brand_style_generations_touch_on_progress ON public.brand_style_generations;
CREATE TRIGGER brand_style_generations_touch_on_progress
  BEFORE UPDATE OF status, inputs ON public.brand_style_generations
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_generations_touch_on_progress();

REVOKE ALL ON FUNCTION public.brand_style_generations_touch_on_progress() FROM PUBLIC, anon, authenticated;

-- Deleting a saved set or video style makes its letter unsaved again: that is activity too, so the
-- letter gets its own 30 days instead of going the next morning.
CREATE OR REPLACE FUNCTION public.style_sets_touch_round_on_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.generated_variation_id IS NOT NULL THEN
    UPDATE public.brand_style_generations g
       SET last_touched_at = now()
      FROM public.brand_style_variations v
     WHERE v.id = OLD.generated_variation_id AND g.id = v.generation_id;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS brand_kit_reference_sets_touch_round_on_delete ON public.brand_kit_reference_sets;
CREATE TRIGGER brand_kit_reference_sets_touch_round_on_delete
  AFTER DELETE ON public.brand_kit_reference_sets
  FOR EACH ROW
  EXECUTE FUNCTION public.style_sets_touch_round_on_delete();

DROP TRIGGER IF EXISTS brand_reel_styles_touch_round_on_delete ON public.brand_reel_styles;
CREATE TRIGGER brand_reel_styles_touch_round_on_delete
  AFTER DELETE ON public.brand_reel_styles
  FOR EACH ROW
  EXECUTE FUNCTION public.style_sets_touch_round_on_delete();

REVOKE ALL ON FUNCTION public.style_sets_touch_round_on_delete() FROM PUBLIC, anon, authenticated;

-- ─── Files waiting to be deleted from storage ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.style_round_file_removals (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bucket         text NOT NULL CHECK (bucket IN ('brand-kit-assets', 'ai_videos')),
  path           text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 1024),
  -- History only: the round may be deleted before its files are.
  generation_id  uuid,
  attempts       integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bucket, path)
);

COMMENT ON TABLE public.style_round_file_removals IS
  'ENG-2419: files of removed style letters, deleted from storage by the daily /api/cron/style-round-cleanup. Service role only.';

ALTER TABLE public.style_round_file_removals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.style_round_file_removals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.style_round_file_removals TO service_role;

-- ─── Which letters of a round may go ──────────────────────────────────────────────────────

-- The letters of a round whose versions may all be removed, and that still have one not removed.
-- Read under the round's lock by `clean_up_style_round`; read without it only to pick rounds.
CREATE OR REPLACE FUNCTION public.style_round_removable_letters(p_generation_id uuid)
RETURNS SETOF text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT v.letter
    FROM public.brand_style_variations v
   WHERE v.generation_id = p_generation_id
   GROUP BY v.letter
  HAVING
    -- No version saved, and none named by a set or a video style (a save that stopped halfway).
    bool_and(v.adopted_reference_set_id IS NULL AND v.adopted_reel_style_id IS NULL)
    AND NOT bool_or(EXISTS (SELECT 1 FROM public.brand_kit_reference_sets s WHERE s.generated_variation_id = v.id))
    AND NOT bool_or(EXISTS (SELECT 1 FROM public.brand_reel_styles r WHERE r.generated_variation_id = v.id))
    -- Every version finished (painted or failed): none queued or painting.
    AND bool_and(COALESCE(v.paint_state->>'status', '') IN ('ready', 'failed'))
    -- No charge still moving or not known.
    AND NOT bool_or(COALESCE(v.charge_status, '') IN ('held', 'settling', 'refunding', 'indeterminate'))
    -- A failed version that was charged is being checked by the A47 team: left for them.
    AND NOT bool_or(v.paint_state->>'status' = 'failed' AND v.charge_status IS NOT NULL AND v.charge_status <> 'refunded')
    -- Something is left to remove.
    AND bool_or(v.paint_state->'removed' IS NULL)
$$;

REVOKE ALL ON FUNCTION public.style_round_removable_letters(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.style_round_removable_letters(uuid) TO service_role;

-- Rounds with a letter to remove, in random order. Every round returned loses at least one letter when
-- its step succeeds (a marked letter is never returned again). A round whose step keeps failing (a lock
-- timeout, say) is returned again, and the random order keeps it from taking every place every day.
CREATE OR REPLACE FUNCTION public.style_rounds_to_clean(p_cutoff timestamptz, p_limit integer)
RETURNS TABLE (id uuid)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT g.id
    FROM public.brand_style_generations g
   WHERE g.status <> 'running'
     AND g.last_touched_at < p_cutoff
     AND EXISTS (SELECT 1 FROM public.style_round_removable_letters(g.id))
   ORDER BY random()
   LIMIT GREATEST(LEAST(p_limit, 200), 0)
$$;

REVOKE ALL ON FUNCTION public.style_rounds_to_clean(timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.style_rounds_to_clean(timestamptz, integer) TO service_role;

-- ─── One round, locked ────────────────────────────────────────────────────────────────────

-- Removes one round's unsaved letters (see the header). Returns what it removed, or why it skipped.
-- A dry run does every step and then rolls them back, so it counts exactly what a real run would remove.
CREATE OR REPLACE FUNCTION public.clean_up_style_round(
  p_generation_id uuid,
  p_cutoff timestamptz,
  p_note text,
  p_dry_run boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
SET lock_timeout = '10s'
AS $$
DECLARE
  round      public.brand_style_generations;
  is_reel    boolean;
  file_bucket text;
  own_folder text;
  letters    text[];
  versions   uuid[];
  candidates uuid[];
  removable  uuid[];
  paths      text[];
  files      text[];
  outcome    jsonb;
BEGIN
  IF p_note IS NULL OR char_length(p_note) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'a removed letter needs its note' USING ERRCODE = 'check_violation';
  END IF;

  -- The lock every action on the round also takes (it writes last_touched_at first).
  SELECT * INTO round FROM public.brand_style_generations WHERE id = p_generation_id FOR UPDATE;
  IF round.id IS NULL THEN
    RETURN jsonb_build_object('skipped', 'not_found');
  END IF;
  IF round.status = 'running' OR round.last_touched_at >= p_cutoff THEN
    RETURN jsonb_build_object('skipped', 'active');
  END IF;

  is_reel := round.kind = 'reel';
  file_bucket := CASE WHEN is_reel THEN 'ai_videos' ELSE 'brand-kit-assets' END;
  -- `samplePaths` (reel-style-round.ts) and the painters' paths (style-generation-run.ts).
  own_folder := CASE
    WHEN is_reel THEN 'style-sets/' || round.client_workspace_id || '/' || round.id || '/'
    ELSE round.client_workspace_id || '/' || round.brand_kit_id || '/style-sets/' || round.id || '/'
  END;

  BEGIN
    -- The round's versions too: a charge settled or checked by another path (billing, ops) waits, so the
    -- letters below are chosen from what is really there.
    PERFORM 1 FROM public.brand_style_variations v WHERE v.generation_id = round.id ORDER BY v.id FOR UPDATE;

    SELECT array_agg(letter) INTO letters FROM public.style_round_removable_letters(round.id) AS letter;
    IF letters IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'eng2419_nothing';
    END IF;

    -- Every version of those letters that is not marked yet.
    SELECT array_agg(v.id) INTO versions
      FROM public.brand_style_variations v
     WHERE v.generation_id = round.id AND v.letter = ANY(letters) AND v.paint_state->'removed' IS NULL;

    UPDATE public.brand_style_variations v
       SET paint_state = v.paint_state || jsonb_build_object(
             'status', 'failed', 'error', p_note, 'removed', true,
             -- A painted letter still counts as painted when its round finishes again (a retry of another).
             'removedFrom', v.paint_state->>'status'),
           updated_at = now()
     WHERE v.id = ANY(versions);

    -- The marked versions' files: painted slides, or a reel look's samples and stills, and their previews.
    SELECT array_agg(DISTINCT p) INTO paths FROM (
      SELECT slide->>'path' AS p
        FROM public.brand_style_variations v, jsonb_array_elements(
               CASE WHEN jsonb_typeof(v.paint_state->'slides') = 'array' THEN v.paint_state->'slides' ELSE '[]'::jsonb END) AS slide
       WHERE v.id = ANY(versions)
      UNION ALL
      SELECT v.paint_state->'tall'->>'path' FROM public.brand_style_variations v WHERE v.id = ANY(versions)
      UNION ALL
      SELECT v.paint_state->'wide'->>'path' FROM public.brand_style_variations v WHERE v.id = ANY(versions)
      UNION ALL
      SELECT still->>'path'
        FROM public.brand_style_variations v, jsonb_array_elements(
               CASE WHEN jsonb_typeof(v.paint_state->'stills') = 'array' THEN v.paint_state->'stills' ELSE '[]'::jsonb END) AS still
       WHERE v.id = ANY(versions)
      UNION ALL
      SELECT preview->>'path'
        FROM public.brand_style_variations v, jsonb_array_elements(
               CASE WHEN jsonb_typeof(v.preview_paths) = 'array' THEN v.preview_paths ELSE '[]'::jsonb END) AS preview
       WHERE v.id = ANY(versions)
    ) found
    WHERE p IS NOT NULL AND left(p, char_length(own_folder)) = own_folder;

    IF NOT is_reel THEN
      -- The painted slides' picture rows, locked: a set item or a read naming one now waits for this
      -- step, and then fails on the missing row instead of naming a removed picture.
      SELECT array_agg(id) INTO candidates FROM (
        SELECT a.id
          FROM public.brand_kit_assets a
         WHERE a.brand_kit_id = round.brand_kit_id
           AND a.id IN (
             -- The CASE keeps a malformed id from being cast (WHERE order is not guaranteed).
             SELECT CASE WHEN slide->>'assetId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                         THEN (slide->>'assetId')::uuid END
               FROM public.brand_style_variations v, jsonb_array_elements(
                      CASE WHEN jsonb_typeof(v.paint_state->'slides') = 'array' THEN v.paint_state->'slides' ELSE '[]'::jsonb END) AS slide
              WHERE v.id = ANY(versions)
           )
         ORDER BY a.id
           FOR UPDATE OF a
      ) locked;
      -- The style selection is read under a share lock, so it cannot start naming one meanwhile.
      PERFORM 1 FROM public.brand_kits k WHERE k.id = round.brand_kit_id FOR SHARE;

      SELECT array_agg(a.id) INTO removable
        FROM public.brand_kit_assets a
       WHERE a.id = ANY(candidates)
         -- A picture made the logo (or anything but a plain picture) is the brand's.
         AND a.kind = 'image'
         -- Only this round's own pictures: a slide the bytes dedupe matched to an upload, a read or
         -- another round's slide points at that row, which is never this round's to remove.
         AND left(a.storage_path, char_length(own_folder)) = own_folder
         AND NOT EXISTS (SELECT 1 FROM public.brand_kit_reference_set_items i WHERE i.asset_id = a.id)
         AND NOT EXISTS (SELECT 1 FROM public.brand_kit_asset_sources s WHERE s.asset_id = a.id)
         AND NOT EXISTS (
           SELECT 1 FROM public.brand_kits k
            WHERE k.id = round.brand_kit_id AND strpos(COALESCE(k.visual_identity::text, ''), a.id::text) > 0)
         -- Any other version of any round of this brand (saved, other letters, other rounds).
         AND NOT EXISTS (
           SELECT 1
             FROM public.brand_style_variations ov
             JOIN public.brand_style_generations og ON og.id = ov.generation_id
            WHERE og.brand_kit_id = round.brand_kit_id
              AND ov.id <> ALL(versions)
              AND strpos(ov.paint_state::text, a.id::text) > 0)
         -- Any round's inputs (an example read from the brand's pictures).
         AND NOT EXISTS (
           SELECT 1 FROM public.brand_style_generations og
            WHERE og.brand_kit_id = round.brand_kit_id AND strpos(og.inputs::text, a.id::text) > 0);

      DELETE FROM public.brand_kit_assets a WHERE a.id = ANY(removable);
    END IF;

    -- A file goes only when nothing left names its path.
    SELECT array_agg(p) INTO files
      FROM unnest(COALESCE(paths, '{}'::text[])) AS p
     WHERE NOT EXISTS (
             SELECT 1 FROM public.brand_kit_assets a
              WHERE a.brand_kit_id = round.brand_kit_id AND a.storage_path = p)
       AND NOT EXISTS (
             SELECT 1
               FROM public.brand_style_variations ov
               JOIN public.brand_style_generations og ON og.id = ov.generation_id
              WHERE og.client_workspace_id = round.client_workspace_id
                AND ov.id <> ALL(versions)
                AND (strpos(ov.paint_state::text, p) > 0 OR strpos(ov.preview_paths::text, p) > 0))
       AND NOT EXISTS (
             SELECT 1 FROM public.brand_style_generations og
              WHERE og.client_workspace_id = round.client_workspace_id AND strpos(og.inputs::text, p) > 0)
       AND NOT EXISTS (
             SELECT 1 FROM public.brand_reel_styles r
              WHERE r.client_workspace_id = round.client_workspace_id
                AND strpos(COALESCE(r.kit::text, '') || COALESCE(r.style_profile::text, ''), p) > 0)
       AND NOT EXISTS (
             SELECT 1 FROM public.brand_kit_reference_sets s
              WHERE s.client_workspace_id = round.client_workspace_id
                AND strpos(COALESCE(s.style_profile::text, ''), p) > 0);

    INSERT INTO public.style_round_file_removals (bucket, path, generation_id)
    SELECT file_bucket, p, round.id FROM unnest(COALESCE(files, '{}'::text[])) AS p
    ON CONFLICT (bucket, path) DO NOTHING;

    outcome := jsonb_build_object(
      'letters', to_jsonb(letters),
      'versions', COALESCE(array_length(versions, 1), 0),
      'pictures', COALESCE(array_length(removable, 1), 0),
      'files', COALESCE(array_length(files, 1), 0),
      'dry_run', p_dry_run
    );
    IF p_dry_run THEN
      -- Undo every step above; `outcome` is kept (variables are not rolled back).
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'eng2419_dry_run';
    END IF;
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM = 'eng2419_dry_run' THEN
        RETURN outcome;
      ELSIF SQLERRM = 'eng2419_nothing' THEN
        RETURN jsonb_build_object('skipped', 'nothing');
      END IF;
      RAISE;
  END;

  RETURN outcome;
END;
$$;

REVOKE ALL ON FUNCTION public.clean_up_style_round(uuid, timestamptz, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clean_up_style_round(uuid, timestamptz, text, boolean) TO service_role;

COMMIT;

-- Check after applying:
--   SELECT count(*) FILTER (WHERE last_touched_at IS NULL) AS missing FROM public.brand_style_generations;
--   Expected: 0.
--   SELECT * FROM public.style_rounds_to_clean(now() - interval '30 days', 25);
--   Expected: no rows on the day it is applied (every round was just touched).
