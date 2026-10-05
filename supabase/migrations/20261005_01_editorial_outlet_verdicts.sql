-- ENG-1025 — remembered reputability verdicts for news outlets.
--
-- The social-first morning needs two REPUTABLE outlets behind every pick, from any outlet on the
-- web rather than only the client's own feeds. Outlets outside the hand-verified catalogue are
-- judged by a small model; this table remembers each verdict so the same outlet gets the same
-- answer every morning and the list can be reviewed (and corrected) by a person.
--
-- One row per bare host (no `www.`), shared by every workspace: whether an outlet is a newsroom is
-- a property of the outlet, not of the client reading it. Hard no-list hosts (social, video,
-- press-release, aggregators, blog platforms, forums) are refused in code and never reach this
-- table. Service role only: the morning run reads and writes it; no client ever does.

CREATE TABLE IF NOT EXISTS public.editorial_outlet_verdicts (
  host text PRIMARY KEY CHECK (host = lower(host) AND host !~ '^www\.' AND length(host) BETWEEN 3 AND 253),
  verdict text NOT NULL CHECK (verdict IN ('reputable', 'not_reputable')),
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  -- The model that judged it, or 'person' when a reviewer set it by hand.
  judged_by text NOT NULL CHECK (length(judged_by) BETWEEN 1 AND 120),
  -- One headline the outlet carried when it was judged — what the judge was shown besides the host.
  sample_url text CHECK (sample_url IS NULL OR length(sample_url) <= 2000),
  judged_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.editorial_outlet_verdicts IS
  'ENG-1025: remembered reputable/not_reputable verdict per news host for the Daily Editorial two-source rule. Reviewable; judged_by=person overrides.';

ALTER TABLE public.editorial_outlet_verdicts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.editorial_outlet_verdicts FROM anon, authenticated;
