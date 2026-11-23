-- ENG-2265 — the Ad review audit: "Was the AI right?" on each check, and every check_ad run recorded.
-- Staging first. Not billing: no credits, usage, plans, prices or quotes.
--
-- 1. `ad_check_verdicts`: a staff member's Right / Wrong on one check of one `ad_check_runs` run, with
--    an optional note on Wrong ("hand at 0:04"). Append-only: marking again adds a row, and the newest
--    row for a (run, check) counts. The reviewer is the logged-in staff member, set by the server.
--    Staff can read; only the service role writes (the Ad review server action, after `is_staff`).
--
-- 2. `ad_check_runs.source`: where a run came from. `check_ad` over MCP (`'mcp'`) and the automatic
--    check after `make_ad` (`'auto'`) also record runs now, but only on Ad review test videos, so
--    every run still belongs to one test video. Existing rows all came from the re-run script
--    (`'rerun'`, the default).
--
-- Readers must work while either change is missing (production before this migration).

BEGIN;

-- 2. Where a run came from.
ALTER TABLE public.ad_check_runs
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'rerun';

ALTER TABLE public.ad_check_runs DROP CONSTRAINT IF EXISTS ad_check_runs_source_check;
ALTER TABLE public.ad_check_runs
  ADD CONSTRAINT ad_check_runs_source_check CHECK (source IN ('rerun', 'mcp', 'auto'));

COMMENT ON TABLE public.ad_check_runs IS
  'ENG-2015 / ENG-2265: append-only trace of every AI ad check run on an Ad review test video (re-run script, check_ad over MCP, the automatic make_ad check): version, input, parsed result, raw model answers, cost, time. Staff only.';

-- 1. Verdicts.
CREATE TABLE IF NOT EXISTS public.ad_check_verdicts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_check_run_id uuid NOT NULL REFERENCES public.ad_check_runs (id) ON DELETE CASCADE,
  check_id text NOT NULL CHECK (check_id ~ '^[a-z_]{1,40}$'),
  verdict text NOT NULL CHECK (verdict IN ('right', 'wrong')),
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  reviewer_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ad_check_verdicts_run_check_idx
  ON public.ad_check_verdicts (ad_check_run_id, check_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.ad_check_verdicts_no_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- A deleted reviewer's account clears `reviewer_id` (ON DELETE SET NULL); nothing else may change.
  IF NEW.reviewer_id IS NULL AND OLD.reviewer_id IS NOT NULL
     AND (NEW.id, NEW.ad_check_run_id, NEW.check_id, NEW.verdict, NEW.note, NEW.created_at)
         IS NOT DISTINCT FROM (OLD.id, OLD.ad_check_run_id, OLD.check_id, OLD.verdict, OLD.note, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ad_check_verdicts is append-only: add a new verdict instead of changing one';
END;
$$;

DROP TRIGGER IF EXISTS ad_check_verdicts_no_update ON public.ad_check_verdicts;
CREATE TRIGGER ad_check_verdicts_no_update
  BEFORE UPDATE ON public.ad_check_verdicts
  FOR EACH ROW EXECUTE FUNCTION public.ad_check_verdicts_no_update();

ALTER TABLE public.ad_check_verdicts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_check_verdicts_staff_select ON public.ad_check_verdicts;
CREATE POLICY ad_check_verdicts_staff_select
  ON public.ad_check_verdicts FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

REVOKE ALL ON public.ad_check_verdicts FROM PUBLIC;
REVOKE ALL ON public.ad_check_verdicts FROM anon;
REVOKE ALL ON public.ad_check_verdicts FROM authenticated;
GRANT SELECT ON public.ad_check_verdicts TO authenticated;
GRANT SELECT, INSERT ON public.ad_check_verdicts TO service_role;

REVOKE ALL ON FUNCTION public.ad_check_verdicts_no_update() FROM PUBLIC;

COMMENT ON TABLE public.ad_check_verdicts IS
  'ENG-2265: append-only staff Right / Wrong on one check of one ad_check_runs run; the newest per (run, check) counts. Staff only.';

COMMIT;
