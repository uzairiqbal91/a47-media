-- ENG-295 — the selected variant's RENDERER travels with its pixels, from the constrained column.
--
-- HAND-RUN IN SUPABASE SQL EDITOR. The application does not apply migrations automatically.
--
-- THE DEFECT. 20260813_render_variant_carries_its_own_qa.sql made the QA snapshot travel with the
-- selected variant's images. It left the field sitting beside it — `render_metadata.renderer` —
-- describing whichever renderer happened to write `carousel_copy` last. That field is what
-- `carouselRequiresQaEvidence()` keys on to decide whether the QA gate applies at all, so a wrong
-- value does not merely mislabel a row: it switches the gate off.
--
-- Measured on production 2026-08-13, across EVERY selected variant:
--
--   pixels actually from | carousel_copy said | rows
--   ---------------------+--------------------+-----
--   ai_reference         | html_css           |    5   <- stale label from the compare render
--   ai_reference         | (absent)           |    1   <- gate skipped entirely
--
-- Never once correct. `render-html-carousel.ts:866` assigns the whole `render_metadata` (including
-- `renderer: 'html_css'`) onto `carousel_copy`; `render-ai-reference-carousel.ts` puts its own
-- metadata on the VARIANT row and never touches `carousel_copy`. So an html render followed by an
-- AI selection leaves the html label in place, and an AI-only render leaves no label at all.
--
-- THE FIX, and why it reads `method` rather than the JSON. `content_render_variants.method` is
-- CHECK-constrained to exactly ('html_css','ai_reference') — the same vocabulary the gate expects,
-- enforced by the database. `render_metadata->>'renderer'` is a blob field one renderer populates
-- and the other does not. Projecting from the constrained column means the label cannot drift from
-- the row that owns the pixels, and cannot be absent.
--
-- Everything else is byte-identical to 20260813_render_variant_carries_its_own_qa.sql.

BEGIN;

CREATE OR REPLACE FUNCTION public.select_content_render_variant(p_variant_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  selected_variant public.content_render_variants%ROWTYPE;
  selected_output_id uuid;
  expected_count integer;
  actual_count integer;
  output_slide_count integer;
  invalid_url_count integer;
  current_copy jsonb;
  next_copy jsonb;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service role required';
  END IF;

  -- Resolve the shared parent before taking row locks. All selections for one
  -- output then acquire locks in the same order: output first, variant second.
  SELECT content_output_id INTO selected_output_id
  FROM public.content_render_variants
  WHERE id = p_variant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'render variant not found';
  END IF;

  PERFORM 1
  FROM public.content_outputs
  WHERE id = selected_output_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'content output not found';
  END IF;

  SELECT * INTO selected_variant
  FROM public.content_render_variants
  WHERE id = p_variant_id
  FOR UPDATE;

  IF NOT FOUND OR selected_variant.content_output_id IS DISTINCT FROM selected_output_id THEN
    RAISE EXCEPTION 'render variant changed while selection was in progress; retry';
  END IF;

  IF selected_variant.status NOT IN ('pass', 'needs_review') THEN
    RAISE EXCEPTION 'render variant is not selectable in status %', selected_variant.status;
  END IF;

  IF jsonb_typeof(selected_variant.image_urls) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'render variant image_urls must be an array';
  END IF;

  IF COALESCE(selected_variant.render_metadata->>'expected_count', '') !~ '^[1-9][0-9]*$' THEN
    RAISE EXCEPTION 'render variant expected_count must be a positive integer';
  END IF;

  actual_count := jsonb_array_length(selected_variant.image_urls);
  expected_count := (selected_variant.render_metadata->>'expected_count')::integer;

  -- Renderers return a POSITION-ALIGNED url array, so a withheld slide arrives here as ''.
  -- This is what refuses it.
  SELECT count(*)
  INTO invalid_url_count
  FROM jsonb_array_elements(selected_variant.image_urls) AS image_url(value)
  WHERE jsonb_typeof(value) IS DISTINCT FROM 'string'
     OR btrim(value #>> '{}') = '';

  IF invalid_url_count > 0 THEN
    RAISE EXCEPTION 'render variant contains % invalid image URL(s)', invalid_url_count;
  END IF;

  IF actual_count = 0 OR actual_count <> expected_count THEN
    RAISE EXCEPTION 'render variant is incomplete (%/% slides)', actual_count, expected_count;
  END IF;

  SELECT CASE
    WHEN jsonb_typeof(COALESCE(output.carousel_copy->'slides', 'null'::jsonb)) = 'array'
      THEN jsonb_array_length(output.carousel_copy->'slides')
    ELSE 0
  END
  INTO output_slide_count
  FROM public.content_outputs AS output
  WHERE output.id = selected_output_id;

  IF output_slide_count <> expected_count THEN
    RAISE EXCEPTION 'content output slide count does not match render variant (%/% slides)',
      output_slide_count, expected_count;
  END IF;

  -- Two statements avoid a transient partial-unique-index collision while
  -- switching from one selected sibling to another.
  UPDATE public.content_render_variants
  SET is_selected = false, updated_at = now()
  WHERE content_output_id = selected_output_id
    AND is_selected;

  UPDATE public.content_render_variants
  SET is_selected = true, updated_at = now()
  WHERE id = selected_variant.id;

  SELECT COALESCE(output.carousel_copy, '{}'::jsonb)
  INTO current_copy
  FROM public.content_outputs AS output
  WHERE output.id = selected_output_id;

  -- 1. Per-slide image_url.
  next_copy := CASE
    WHEN jsonb_typeof(COALESCE(current_copy->'slides', '[]'::jsonb)) = 'array' THEN
      jsonb_set(
        current_copy,
        '{slides}',
        COALESCE((
          SELECT jsonb_agg(
            CASE
              WHEN ordinality <= actual_count THEN
                jsonb_set(
                  slide,
                  '{content}',
                  COALESCE(slide->'content', '{}'::jsonb)
                    || jsonb_build_object('image_url', selected_variant.image_urls->>((ordinality - 1)::integer)),
                  true
                )
              ELSE slide
            END
            ORDER BY ordinality
          )
          FROM jsonb_array_elements(COALESCE(current_copy->'slides', '[]'::jsonb))
            WITH ORDINALITY AS item(slide, ordinality)
        ), '[]'::jsonb),
        true
      )
    ELSE current_copy
  END;

  -- 2. Ensure the container exists.
  next_copy := jsonb_set(
    next_copy,
    '{render_metadata}',
    COALESCE(next_copy->'render_metadata', '{}'::jsonb),
    true
  );

  -- 3. ENG-295 — the RENDERER, from the constrained column. Overwrites a predecessor's stale label
  --    (the html_css value left behind by a `compare` render) and fills the absent case. Without
  --    this the QA gate's own discriminator is wrong, and a wrong discriminator disables the gate.
  next_copy := jsonb_set(
    next_copy,
    '{render_metadata,renderer}',
    to_jsonb(selected_variant.method),
    true
  );

  -- 4. The evidence travels with the pixels. A variant with no snapshot DELETES the predecessor's
  --    rather than inheriting it, so the gate fails closed instead of clearing on foreign evidence.
  IF selected_variant.qa_snapshot IS NULL
     OR jsonb_typeof(selected_variant.qa_snapshot) IS DISTINCT FROM 'object' THEN
    next_copy := next_copy #- '{render_metadata,qa_snapshot}';
  ELSE
    next_copy := jsonb_set(
      next_copy,
      '{render_metadata,qa_snapshot}',
      selected_variant.qa_snapshot,
      true
    );
  END IF;

  UPDATE public.content_outputs AS output
  SET
    generated_image_urls = selected_variant.image_urls,
    carousel_copy = next_copy,
    review_status = 'draft',
    reviewed_at = NULL,
    reviewed_by = NULL,
    rejection_reason = NULL
  WHERE output.id = selected_output_id;

  RETURN selected_variant.id;
END;
$$;

REVOKE ALL ON FUNCTION public.select_content_render_variant(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.select_content_render_variant(uuid) TO service_role;

-- ─── Backfill every already-selected variant ───
-- Six rows on prod at authoring time, none of them correct. Keyed off the selected variant so it is
-- idempotent and cannot invent a label for an output that has no selected variant.
UPDATE public.content_outputs AS output
SET carousel_copy = jsonb_set(
  jsonb_set(
    COALESCE(output.carousel_copy, '{}'::jsonb),
    '{render_metadata}',
    COALESCE(output.carousel_copy->'render_metadata', '{}'::jsonb),
    true
  ),
  '{render_metadata,renderer}',
  to_jsonb(v.method),
  true
)
FROM public.content_render_variants AS v
WHERE v.content_output_id = output.id
  AND v.is_selected
  AND COALESCE(output.carousel_copy->'render_metadata'->>'renderer', '') IS DISTINCT FROM v.method;

COMMIT;

-- Post-apply verification (read-only):
--
-- The projection must mention the renderer:
--   SELECT position('render_metadata,renderer' IN prosrc) > 0 AS projects_renderer
--   FROM pg_proc WHERE proname = 'select_content_render_variant';
--   Expected: t
--
-- ZERO selected variants may disagree with their output's recorded renderer:
--   SELECT count(*) AS mislabelled
--   FROM public.content_render_variants v
--   JOIN public.content_outputs o ON o.id = v.content_output_id
--   WHERE v.is_selected
--     AND COALESCE(o.carousel_copy->'render_metadata'->>'renderer','') IS DISTINCT FROM v.method;
--   Expected: 0
--
-- Grants must be service_role only:
--   SELECT proacl FROM pg_proc WHERE proname = 'select_content_render_variant';
