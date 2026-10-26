-- ENG-1547 — style switch: one locked insert with the cap, a switch mark no render can wipe, and
-- jsonb_set so a mid-run metadata write cannot drop a key another writer set.
--
-- The switch does NOT write runs.metadata.style_choice here. The version is painted from its own
-- render_metadata.styleChoice, and the choice reaches the run only once that version is on screen
-- (`syncStyleChoiceWithSelection`, on every selection). The run's choice at switch time is kept as
-- previousStyleChoice, so selecting the replaced version again restores it. A failed or killed
-- paint leaves the piece's chip and its next re-render on the set it is actually in (ENG-1656).
--
-- No billing. Staging first, then production BEFORE the promotion that carries ENG-1547:
-- `mergeRunMetadata` falls back to the old whole-object write while the function is missing.

BEGIN;

CREATE OR REPLACE FUNCTION public.insert_style_switch_variant(
  p_content_output_id uuid,
  p_run_id uuid,
  p_workspace_id uuid,
  p_method text,
  p_style_choice jsonb,
  p_previous_variant_id uuid,
  p_cap integer
)
RETURNS TABLE(variant_id uuid, previous_still_there boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_used integer;
  v_attempt integer;
  v_id uuid;
  v_try integer := 0;
  v_previous_choice jsonb;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service role required';
  END IF;
  IF p_content_output_id IS NULL OR p_run_id IS NULL OR p_workspace_id IS NULL
     OR p_cap IS NULL OR p_cap < 1
     OR p_method IS NULL OR p_method NOT IN ('html_css', 'ai_reference')
     OR p_style_choice IS NULL OR jsonb_typeof(p_style_choice) <> 'object' THEN
    RAISE EXCEPTION 'invalid style switch insert' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('style_switch:' || p_content_output_id::text, 0));

  IF NOT EXISTS (
    SELECT 1
      FROM public.content_outputs
     WHERE id = p_content_output_id
       AND run_id = p_run_id
       AND client_workspace_id = p_workspace_id
  ) THEN
    RAISE EXCEPTION 'piece not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT metadata->'style_choice' INTO v_previous_choice
    FROM public.runs
   WHERE id = p_run_id
     AND client_workspace_id = p_workspace_id;

  IF p_previous_variant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM public.content_render_variants
     WHERE id = p_previous_variant_id
       AND content_output_id = p_content_output_id
       AND client_workspace_id = p_workspace_id
  ) THEN
    RAISE EXCEPTION 'the previous version was removed';
  END IF;

  -- A second switch while one is still painting would race it: whichever finished last would be
  -- selected, whatever the operator picked last.
  IF EXISTS (
    SELECT 1
      FROM public.content_render_variants
     WHERE content_output_id = p_content_output_id
       AND client_workspace_id = p_workspace_id
       AND render_metadata->'styleSwitch' = 'true'::jsonb
       AND status IN ('queued', 'rendering')
  ) THEN
    RAISE EXCEPTION 'style switch in progress' USING ERRCODE = 'P0001';
  END IF;

  -- A failed switch never got its pictures, so it does not spend one of the free switches.
  SELECT COUNT(*) INTO v_used
    FROM public.content_render_variants
   WHERE content_output_id = p_content_output_id
     AND client_workspace_id = p_workspace_id
     AND render_metadata->'styleSwitch' = 'true'::jsonb
     AND status <> 'failed';

  IF v_used >= p_cap THEN
    RAISE EXCEPTION 'style switch cap reached' USING ERRCODE = 'P0001';
  END IF;

  -- A normal render allocates attempt numbers outside this lock (`nextCarouselRenderAttempt`), so
  -- the unique (content_output_id, method, attempt_number) index can refuse ours. Take the next one.
  LOOP
    v_try := v_try + 1;
    SELECT COALESCE(MAX(attempt_number), 0) + 1 INTO v_attempt
      FROM public.content_render_variants
     WHERE content_output_id = p_content_output_id
       AND method = p_method;
    BEGIN
      INSERT INTO public.content_render_variants (
        content_output_id,
        run_id,
        client_workspace_id,
        method,
        status,
        attempt_number,
        render_metadata
      ) VALUES (
        p_content_output_id,
        p_run_id,
        p_workspace_id,
        p_method,
        'queued',
        v_attempt,
        jsonb_build_object(
          'styleSwitch', true,
          'styleChoice', p_style_choice,
          'previousVariantId', p_previous_variant_id,
          'previousStyleChoice', COALESCE(v_previous_choice, 'null'::jsonb)
        )
      )
      RETURNING id INTO v_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_try >= 3 THEN
        RAISE;
      END IF;
    END;
  END LOOP;

  RETURN QUERY SELECT v_id, true;
END;
$function$;

COMMENT ON FUNCTION public.insert_style_switch_variant(uuid, uuid, uuid, text, jsonb, uuid, integer) IS
  'ENG-1547: insert a queued style-switch variant under a per-piece lock. Refuses while another switch is queued or rendering, and once the free-switch cap (failed switches not counted) is used. Does not touch runs.metadata.';

REVOKE ALL ON FUNCTION public.insert_style_switch_variant(uuid, uuid, uuid, text, jsonb, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insert_style_switch_variant(uuid, uuid, uuid, text, jsonb, uuid, integer)
  TO service_role;

-- Every render completion replaces render_metadata whole (`completeCarouselRenderVariant`, the
-- slide editors). Without this the switch mark vanished on the first write and the cap undercounted.
CREATE OR REPLACE FUNCTION public.keep_style_switch_marks()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF OLD.render_metadata->'styleSwitch' = 'true'::jsonb
     AND (NEW.render_metadata IS NULL OR NEW.render_metadata->'styleSwitch' IS DISTINCT FROM 'true'::jsonb) THEN
    NEW.render_metadata := COALESCE(NEW.render_metadata, '{}'::jsonb) || jsonb_build_object(
      'styleSwitch', true,
      'styleChoice', OLD.render_metadata->'styleChoice',
      'previousVariantId', OLD.render_metadata->'previousVariantId'
    );
    -- Absent on a switch row made before previousStyleChoice existed; inventing a null would make
    -- selecting its replaced version clear the piece's choice.
    IF OLD.render_metadata ? 'previousStyleChoice' THEN
      NEW.render_metadata := NEW.render_metadata
        || jsonb_build_object('previousStyleChoice', OLD.render_metadata->'previousStyleChoice');
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS content_render_variants_keep_style_switch_marks ON public.content_render_variants;
CREATE TRIGGER content_render_variants_keep_style_switch_marks
  BEFORE UPDATE OF render_metadata ON public.content_render_variants
  FOR EACH ROW
  EXECUTE FUNCTION public.keep_style_switch_marks();

CREATE OR REPLACE FUNCTION public.merge_run_metadata(
  p_run_id uuid,
  p_workspace_id uuid,
  p_patch jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_key text;
  v_next jsonb;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service role required';
  END IF;
  IF p_run_id IS NULL OR p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'invalid run metadata merge' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(metadata, '{}'::jsonb)
    INTO v_next
    FROM public.runs
   WHERE id = p_run_id
     AND (p_workspace_id IS NULL OR client_workspace_id IS NOT DISTINCT FROM p_workspace_id)
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'run not found' USING ERRCODE = 'P0002';
  END IF;

  FOR v_key IN SELECT jsonb_object_keys(p_patch)
  LOOP
    v_next := jsonb_set(v_next, ARRAY[v_key], p_patch -> v_key, true);
  END LOOP;

  UPDATE public.runs
     SET metadata = v_next
   WHERE id = p_run_id
     AND (p_workspace_id IS NULL OR client_workspace_id IS NOT DISTINCT FROM p_workspace_id);
END;
$function$;

COMMENT ON FUNCTION public.merge_run_metadata(uuid, uuid, jsonb) IS
  'ENG-1547: jsonb_set each key of the patch onto runs.metadata. Keys not in the patch, including style_choice, stay.';

REVOKE ALL ON FUNCTION public.merge_run_metadata(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_run_metadata(uuid, uuid, jsonb)
  TO service_role;

COMMIT;
