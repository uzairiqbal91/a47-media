-- ENG-1070 — the Daily Editorial asks a workspace owner whether a website is trustworthy.
--
-- Andre, 6 Oct 2026: a watch-list post that no news outlet covers may be picked when at least two
-- other websites cover it. The AI judges each site; when it is unsure, the workspace owner decides
-- with one click on the Today card, and that decision holds for THAT workspace only, from then on.
--
-- 1. `editorial_outlet_verdicts.verdict` gains 'unsure': a real publication that is not clearly a
--    newsroom (an events guide, a city or lifestyle magazine). The news rules count only
--    'reputable', so nothing they decide changes; 'unsure' is what the two-website rule asks about.
-- 2. `editorial_outlet_trust`: one row per (workspace, host) the owner decided. It overrides the
--    global verdict for that workspace only. The hard no-list (social, PR wires, blogs) still wins
--    in code, so a click cannot make Instagram a source.

BEGIN;

ALTER TABLE public.editorial_outlet_verdicts
  DROP CONSTRAINT IF EXISTS editorial_outlet_verdicts_verdict_check;
ALTER TABLE public.editorial_outlet_verdicts
  ADD CONSTRAINT editorial_outlet_verdicts_verdict_check
  CHECK (verdict IN ('reputable', 'not_reputable', 'unsure'));

CREATE TABLE IF NOT EXISTS public.editorial_outlet_trust (
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  host text NOT NULL CHECK (host = lower(host) AND host !~ '^www\.' AND length(host) BETWEEN 3 AND 253),
  trusted boolean NOT NULL,
  decided_by uuid,
  sample_url text CHECK (sample_url IS NULL OR length(sample_url) <= 2000),
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_workspace_id, host)
);

COMMENT ON TABLE public.editorial_outlet_trust IS
  'ENG-1070: a workspace owner''s one-click decision that a website is (or is not) trustworthy for the Daily Editorial two-website rule. Per workspace; overrides editorial_outlet_verdicts for that workspace only.';

ALTER TABLE public.editorial_outlet_trust ENABLE ROW LEVEL SECURITY;
-- Default privileges grant every new table to anon and authenticated at CREATE time (TRUNCATE
-- included, which RLS does not police). Service role only: the route writes it after authorising.
REVOKE ALL ON public.editorial_outlet_trust FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.editorial_outlet_trust TO service_role;

COMMIT;
