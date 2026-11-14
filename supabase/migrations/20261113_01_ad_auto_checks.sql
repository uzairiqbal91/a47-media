-- ENG-2049 — the automatic AI check on every make_ad ad, and the remake loop for staff brands.
-- Staging first.
--
-- `ad_auto_checks`: one row per ORIGINAL make_ad ad (its `ai_video_generations` id). make_ad adds it
-- when the ad starts. A background job checks the file once its captions are done, saves the result
-- here, and (staff brands only) remakes a failed ad. A remake never gets a row of its own: it is
-- tracked on the original's row (`current_generation_id`, `remakes`), so it cannot start its own loop.
--
-- `ad_auto_check_remakes`: one row per remake, written BEFORE the video starts, with the fixed inputs.
-- The database refuses a 3rd remake: `attempt` must be 1 or 2, and (original, attempt) is unique.
-- `ad_auto_checks.remakes` is also limited to 0..2, and `spent_cents` to the per-ad spend cap.
--
-- `claim_token` / `claimed_at`: the claim-token pattern from ENG-1993. A run claims the row, and every
-- later write matches its token, so two runs cannot check or remake the same ad twice.
--
-- Service role only (RLS on, no policies), like `check_ad_quotes`. Readers must work while these
-- tables are missing (production gets the code before this migration).
-- Not billing: no credits, usage, plans, prices or quotes are changed. The automatic check is paid by
-- A47; `spent_cents` only records what the remakes and checks cost, to stop at the cap.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_auto_checks (
  generation_id uuid PRIMARY KEY REFERENCES public.ai_video_generations(id) ON DELETE CASCADE,
  publisher_id uuid NOT NULL,
  -- waiting: a check is due once the current file is ready. passed / failed: final result (failed is a
  -- customer's ad, delivered with its fixes). flagged: a person must look. video_failed: no file came.
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'passed', 'failed', 'flagged', 'video_failed')),
  -- The file the next check reads: the ad itself, or its latest remake.
  current_generation_id uuid NOT NULL,
  -- The make_ad start input (prompt, model, length, references). A remake starts from a copy with its fix.
  start_input jsonb NOT NULL CHECK (jsonb_typeof(start_input) = 'object'),
  caption_beats jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(caption_beats) = 'array'),
  platform text NOT NULL DEFAULT 'tiktok' CHECK (platform IN ('tiktok', 'reels', 'shorts', 'meta_feed')),
  -- The latest check: { text, data } where data is the structured check_ad result.
  result jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
  -- Every check run, oldest first, so a person sees what was tried.
  results jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(results) = 'array'),
  remakes smallint NOT NULL DEFAULT 0 CHECK (remakes BETWEEN 0 AND 2),
  -- Checks that errored (unknown, never a fail) on the current file. Retried, then flagged.
  check_errors smallint NOT NULL DEFAULT 0 CHECK (check_errors BETWEEN 0 AND 3),
  -- Usage cents A47 spent on this ad's checks and remakes. The cap is 2000 (USD 20) per ad.
  spent_cents integer NOT NULL DEFAULT 0 CHECK (spent_cents BETWEEN 0 AND 2000),
  flag_reason text CHECK (flag_reason IS NULL OR char_length(flag_reason) <= 500),
  claim_token uuid,
  claimed_at timestamptz,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_auto_checks_current_uidx UNIQUE (current_generation_id)
);

CREATE INDEX IF NOT EXISTS ad_auto_checks_due_idx
  ON public.ad_auto_checks (next_run_at)
  WHERE status = 'waiting';

CREATE TABLE IF NOT EXISTS public.ad_auto_check_remakes (
  original_generation_id uuid NOT NULL REFERENCES public.ad_auto_checks(generation_id) ON DELETE CASCADE,
  attempt smallint NOT NULL CHECK (attempt IN (1, 2)),
  -- Null until the video has started. Then the remake's own `ai_video_generations` id.
  remake_generation_id uuid,
  -- The start input sent, with the fix already written in.
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  -- The failed checks and their fixes that caused this remake.
  reason jsonb NOT NULL CHECK (jsonb_typeof(reason) = 'array'),
  cost_cents integer NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (original_generation_id, attempt),
  CONSTRAINT ad_auto_check_remakes_generation_uidx UNIQUE (remake_generation_id)
);

-- A remake is never an original: it cannot get its own row, so it never starts its own loop or check.
CREATE OR REPLACE FUNCTION public.ad_auto_checks_not_a_remake()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.ad_auto_check_remakes r WHERE r.remake_generation_id = NEW.generation_id
  ) THEN
    RAISE EXCEPTION 'a remake is checked on its original ad, not as a new ad';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ad_auto_checks_not_a_remake ON public.ad_auto_checks;
CREATE TRIGGER ad_auto_checks_not_a_remake
  BEFORE INSERT ON public.ad_auto_checks
  FOR EACH ROW EXECUTE FUNCTION public.ad_auto_checks_not_a_remake();

ALTER TABLE public.ad_auto_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_auto_check_remakes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ad_auto_checks FROM anon, authenticated;
REVOKE ALL ON public.ad_auto_check_remakes FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.ad_auto_checks_not_a_remake() FROM PUBLIC, anon, authenticated;

COMMIT;
