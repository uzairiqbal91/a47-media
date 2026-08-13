-- ENG-197 fix — a selected render variant must carry ITS OWN QA evidence.
--
-- HAND-RUN IN SUPABASE SQL EDITOR. The application does not apply migrations automatically.
--
-- THE DEFECT. `select_content_render_variant` projected the chosen variant's `image_urls` into
-- `content_outputs` but never touched `carousel_copy.render_metadata.qa_snapshot` — the only thing
-- `readCarouselQaFromCarouselCopy` reads, and therefore the only evidence the publish gate
-- (`content-feed/[id]/publish`), the review gate (`content-feed/[id]/review`) and the agent's
-- `review` capability ever judge.
--
-- Reachable path: render with method `compare`. The html_css variant writes a PASSING snapshot and
-- is auto-selected. The operator then picks the AI variant in the panel. `image_urls` flips to the
-- AI render; the snapshot still describes the HTML/CSS one. The gate then clears AI-generated
-- pixels using evidence produced by a different renderer — while the AI variant's real snapshot
-- (`ai_generated_whole_slide`, `exact_copy_ocr_pending`) sits unread in
-- `content_render_variants.qa_snapshot`.
--
-- This is the failure this codebase keeps re-learning: a gate cleared by evidence about a DIFFERENT
-- thing. The gate was never holed — it was handed the wrong exhibit.
--
-- THE FIX. Projection now carries `qa_snapshot` with the pixels, atomically, in the same statement.
-- A variant with NO snapshot DELETES the stale key rather than inheriting its predecessor's, so the
-- gate sees no evidence and fails CLOSED. Everything else is byte-identical to 20260804.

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

  -- Unchanged, and load-bearing for the position-alignment fix: renderers now return a
  -- POSITION-ALIGNED url array, so a withheld slide arrives here as ''. This is what refuses it.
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

  -- 1. Per-slide image_url, exactly as before.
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

  -- 2. NEW: the evidence travels with the pixels. Ensure the container exists, then either write
  --    this variant's snapshot or delete the predecessor's — never leave a foreign one standing.
  next_copy := jsonb_set(
    next_copy,
    '{render_metadata}',
    COALESCE(next_copy->'render_metadata', '{}'::jsonb),
    true
  );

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

COMMIT;

-- Post-apply verification (read-only):
--
-- Grants must be service_role only:
--   SELECT proacl FROM pg_proc WHERE proname = 'select_content_render_variant';
--
-- The projection must mention qa_snapshot (it did not before this migration):
--   SELECT position('qa_snapshot' IN prosrc) > 0 AS projects_qa
--   FROM pg_proc WHERE proname = 'select_content_render_variant';
--   Expected: t
