-- ENG-197: preserve multiple carousel render methods for one content output.
--
-- HAND-RUN IN SUPABASE SQL EDITOR. The application does not apply migrations automatically.
-- Apply to staging first, then main before deploying code that exposes AI-reference rendering.

BEGIN;

CREATE TABLE IF NOT EXISTS public.content_render_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_output_id uuid NOT NULL REFERENCES public.content_outputs(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES public.runs(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('html_css', 'ai_reference')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'rendering', 'pass', 'needs_review', 'failed')),
  attempt_number integer NOT NULL DEFAULT 1 CHECK (attempt_number > 0),
  is_selected boolean NOT NULL DEFAULT false,
  image_urls jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(image_urls) = 'array'),
  qa_snapshot jsonb,
  render_metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(render_metadata) = 'object'),
  model text,
  prompt_version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS content_render_variants_output_created_idx
  ON public.content_render_variants(content_output_id, created_at DESC);

CREATE INDEX IF NOT EXISTS content_render_variants_run_method_idx
  ON public.content_render_variants(run_id, method, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS content_render_variants_output_method_attempt_idx
  ON public.content_render_variants(content_output_id, method, attempt_number);

CREATE UNIQUE INDEX IF NOT EXISTS content_render_variants_one_selected_idx
  ON public.content_render_variants(content_output_id)
  WHERE is_selected;

CREATE OR REPLACE FUNCTION public.validate_content_render_variant_anchor()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  output_run_id uuid;
  output_workspace_id uuid;
  run_workspace_id uuid;
BEGIN
  SELECT output.run_id, output.client_workspace_id
  INTO output_run_id, output_workspace_id
  FROM public.content_outputs AS output
  WHERE output.id = NEW.content_output_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'content output % does not exist', NEW.content_output_id;
  END IF;

  IF output_run_id IS DISTINCT FROM NEW.run_id THEN
    RAISE EXCEPTION 'render variant run % does not match content output run %',
      NEW.run_id, output_run_id;
  END IF;

  IF output_workspace_id IS NULL
     OR output_workspace_id IS DISTINCT FROM NEW.client_workspace_id THEN
    RAISE EXCEPTION 'render variant workspace % does not match content output workspace %',
      NEW.client_workspace_id, output_workspace_id;
  END IF;

  SELECT run.client_workspace_id
  INTO run_workspace_id
  FROM public.runs AS run
  WHERE run.id = NEW.run_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'run % does not exist', NEW.run_id;
  END IF;

  IF run_workspace_id IS NOT NULL
     AND run_workspace_id IS DISTINCT FROM NEW.client_workspace_id THEN
    RAISE EXCEPTION 'render variant workspace % does not match run workspace %',
      NEW.client_workspace_id, run_workspace_id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_content_render_variant_anchor() FROM PUBLIC;

DROP TRIGGER IF EXISTS validate_content_render_variant_anchor
  ON public.content_render_variants;

CREATE TRIGGER validate_content_render_variant_anchor
BEFORE INSERT OR UPDATE OF content_output_id, run_id, client_workspace_id
ON public.content_render_variants
FOR EACH ROW
EXECUTE FUNCTION public.validate_content_render_variant_anchor();

ALTER TABLE public.content_render_variants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS content_render_variants_select_workspace_actor
  ON public.content_render_variants;

CREATE POLICY content_render_variants_select_workspace_actor
  ON public.content_render_variants
  FOR SELECT TO authenticated
  USING (
    run_id IN (
      SELECT runs.id FROM public.runs
      WHERE runs.publisher_id = (SELECT auth.uid())
    )
    OR public.is_staff((SELECT auth.uid()))
    OR client_workspace_id IN (
      SELECT client_workspaces.id FROM public.client_workspaces
      WHERE client_workspaces.created_by = (SELECT auth.uid())
    )
  );

REVOKE ALL ON TABLE public.content_render_variants FROM anon, authenticated;
GRANT SELECT ON TABLE public.content_render_variants TO authenticated;
GRANT ALL ON TABLE public.content_render_variants TO service_role;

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

  UPDATE public.content_outputs AS output
  SET
    generated_image_urls = selected_variant.image_urls,
    carousel_copy = CASE
      WHEN jsonb_typeof(COALESCE(output.carousel_copy->'slides', '[]'::jsonb)) = 'array' THEN
        jsonb_set(
          COALESCE(output.carousel_copy, '{}'::jsonb),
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
            FROM jsonb_array_elements(COALESCE(output.carousel_copy->'slides', '[]'::jsonb))
              WITH ORDINALITY AS item(slide, ordinality)
          ), '[]'::jsonb),
          true
        )
      ELSE output.carousel_copy
    END,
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

COMMENT ON TABLE public.content_render_variants IS
  'Immutable-ish carousel render attempts. Selection atomically projects one complete variant into legacy content_outputs fields.';

COMMIT;

-- Verification:
-- SELECT column_name, data_type FROM information_schema.columns
-- WHERE table_schema = 'public' AND table_name = 'content_render_variants' ORDER BY ordinal_position;
-- SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'content_render_variants';
-- SELECT proname, proacl FROM pg_proc WHERE proname = 'select_content_render_variant';
