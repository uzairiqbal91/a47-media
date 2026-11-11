-- ENG-2015 — a trace of every AI check run on an Ad review test video, staging first.
--
-- `ad_check_runs`: one row per run of the ENG-1832 AI ad check on one `ad_test_videos` row. A re-run
-- adds a new row; nothing is ever updated, so an earlier run is always still there. Each row keeps:
--   * `check_version` and `prompt_hash`: which check list and question wording judged it;
--   * `input`: what the checker was given (the brand block, the plan's hook line, shots and
--     captions, the lessons and product photos in force, and the exact message sent);
--   * `result`: the parsed `AdReview`, with each check's pass / warn / fail, reason and evidence;
--   * `raw_answers`: the model's full answer for every attempt, as returned;
--   * `model`, `cost_usd`, `attempts` and `created_at`.
--
-- Staff only, like `ad_test_videos` and `ad_reviews`. Rows are written with the service role by the
-- re-run script. Updates are refused by a trigger. No delete policy or grant: removing a row is an
-- admin action, and deleting the test video or its workspace removes its runs (cascade).
-- Readers must work while this table is missing (production before this migration).
-- Not billing: no credits, usage, plans, prices or quotes.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_check_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_test_video_id uuid NOT NULL,
  client_workspace_id uuid NOT NULL,
  check_version integer NOT NULL CHECK (check_version >= 1),
  prompt_hash text CHECK (prompt_hash IS NULL OR char_length(prompt_hash) <= 64),
  model text CHECK (model IS NULL OR char_length(model) <= 200),
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  raw_answers jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(raw_answers) = 'array'),
  -- The run's own model spend. Null means unknown, never 0.
  cost_usd numeric CHECK (cost_usd IS NULL OR cost_usd >= 0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_check_runs_video_workspace_fkey FOREIGN KEY (ad_test_video_id, client_workspace_id)
    REFERENCES public.ad_test_videos (id, client_workspace_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ad_check_runs_video_idx
  ON public.ad_check_runs (ad_test_video_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.ad_check_runs_no_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'ad_check_runs is append-only: add a new run instead of changing one';
END;
$$;

DROP TRIGGER IF EXISTS ad_check_runs_no_update ON public.ad_check_runs;
CREATE TRIGGER ad_check_runs_no_update
  BEFORE UPDATE ON public.ad_check_runs
  FOR EACH ROW EXECUTE FUNCTION public.ad_check_runs_no_update();

ALTER TABLE public.ad_check_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_check_runs_staff_select ON public.ad_check_runs;
CREATE POLICY ad_check_runs_staff_select
  ON public.ad_check_runs FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

REVOKE ALL ON public.ad_check_runs FROM PUBLIC;
REVOKE ALL ON public.ad_check_runs FROM anon;
REVOKE ALL ON public.ad_check_runs FROM authenticated;
GRANT SELECT ON public.ad_check_runs TO authenticated;
GRANT SELECT, INSERT ON public.ad_check_runs TO service_role;

REVOKE ALL ON FUNCTION public.ad_check_runs_no_update() FROM PUBLIC;

COMMENT ON TABLE public.ad_check_runs IS
  'ENG-2015: append-only trace of every AI ad check run on an Ad review test video: version, input, parsed result, raw model answers, cost, time. Staff only.';

COMMIT;
