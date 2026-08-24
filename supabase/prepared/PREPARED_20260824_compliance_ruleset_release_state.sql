-- ENG-404 U4 (KTD3) — a baseline rulebook's RELEASE STATE, and the country/regulator pair it is for.
--
-- PENDING PROD APPLICATION — HAND-RUN IN PROD, THEN GRADUATE INTO supabase/migrations/ UNDER
-- `20260824_compliance_ruleset_release_state.sql` WITH AN `APPLIED TO PROD <date>` HEADER.
-- Apply this BEFORE any of the ~17 regime seeds: each seed sets the columns this adds, and a seed
-- run against the older shape would insert a rulebook with no pair and no release state — which the
-- dropdown would then have to guess about. See supabase/prepared/README.md.
--
-- ─── Why approval is a stored column and not an assumption ───
--
-- The jurisdiction dropdown is built from the baselines that actually exist, so a rulebook becomes
-- selectable the moment its seed is applied. That is the wrong trigger. A seed can be applied for
-- testing, staged early, or carry `NEEDS-LEGAL` markers on rules nobody has validated — and the
-- only baseline in production today is exactly that case: `AE-DFSA` is labelled
-- "PENDING LEGAL VALIDATION" and its disclaimer text literally reads
-- "[PENDING DFSA-VALIDATED WORDING]". Applied is not approved.
--
-- So approval becomes queryable release state (KD10, KD15: a regime goes live only on the
-- operator's sign-off), and the dropdown filters on it. EVERY existing row defaults to NOT
-- approved, `AE-DFSA` included — the dropdown starts empty and grows as rulebooks are approved,
-- rather than starting with placeholder wording that reads as real regulatory guidance.
--
-- ─── Why the pair is stored, not parsed out of the key ───
--
-- `jurisdiction` is the lookup key (`AE-DFSA`), and it is tempting to split it on the dash. Two
-- reasons not to: a regulator code can contain one (`AE-ADGM-FSRA`), and the country a client picks
-- must be a display decision the data owns, not a mapping that drifts the first time a key shape
-- changes. `country_code` + `regulator_code` + `regulator_name` make the dropdown a plain SELECT.

BEGIN;

ALTER TABLE public.compliance_rulesets
  ADD COLUMN IF NOT EXISTS is_approved  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approved_at  timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by  uuid REFERENCES public.publishers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS country_code    text,
  ADD COLUMN IF NOT EXISTS regulator_code  text,
  ADD COLUMN IF NOT EXISTS regulator_name  text;

COMMENT ON COLUMN public.compliance_rulesets.is_approved IS
  'ENG-404 KTD3 — release state, NOT "the seed ran". Only an approved, current BASELINE appears in the jurisdiction dropdown. Set by the operator (KD10/KD15) after reading the drafted rulebook; a NEEDS-LEGAL or placeholder rulebook stays false.';
COMMENT ON COLUMN public.compliance_rulesets.country_code IS
  'ENG-404 — ISO 3166-1 alpha-2 of the market this rulebook governs (e.g. AE, SA, MY). The dropdown groups regulators under their country from this column rather than parsing `jurisdiction`.';
COMMENT ON COLUMN public.compliance_rulesets.regulator_code IS
  'ENG-404 — the regulator''s short code (DFSA, FSRA, SCA, CBUAE, …). May itself contain a dash, which is why `jurisdiction` is never split to derive it.';
COMMENT ON COLUMN public.compliance_rulesets.regulator_name IS
  'ENG-404 — the regulator''s full name, shown in the dropdown ("Dubai Financial Services Authority").';

-- An APPROVED baseline must be complete enough to render as a dropdown entry. Enforced rather than
-- assumed: a half-filled approved row would show up as a blank option that stores a real key.
-- Written NOT VALID then VALIDATEd so it cannot fail on legacy rows mid-transaction — every legacy
-- row is is_approved=false, so the constraint is trivially satisfied and validation is instant.
ALTER TABLE public.compliance_rulesets
  DROP CONSTRAINT IF EXISTS compliance_rulesets_approved_needs_pair;
ALTER TABLE public.compliance_rulesets
  ADD CONSTRAINT compliance_rulesets_approved_needs_pair
  CHECK (
    NOT is_approved
    OR (
      country_code   IS NOT NULL AND length(btrim(country_code))   = 2
      AND regulator_code IS NOT NULL AND length(btrim(regulator_code)) > 0
      AND regulator_name IS NOT NULL AND length(btrim(regulator_name)) > 0
    )
  ) NOT VALID;
ALTER TABLE public.compliance_rulesets
  VALIDATE CONSTRAINT compliance_rulesets_approved_needs_pair;

-- Approval is a BASELINE concept. A per-workspace OVERRIDE ruleset tightens an already-approved
-- baseline and never appears in the dropdown, so letting one carry is_approved would be a state
-- with no meaning and one more thing for a future dropdown query to have to exclude.
ALTER TABLE public.compliance_rulesets
  DROP CONSTRAINT IF EXISTS compliance_rulesets_only_baseline_approved;
ALTER TABLE public.compliance_rulesets
  ADD CONSTRAINT compliance_rulesets_only_baseline_approved
  CHECK (NOT is_approved OR client_workspace_id IS NULL) NOT VALID;
ALTER TABLE public.compliance_rulesets
  VALIDATE CONSTRAINT compliance_rulesets_only_baseline_approved;

-- The dropdown's query: current + approved + baseline, ordered by country.
CREATE INDEX IF NOT EXISTS compliance_rulesets_selectable_idx
  ON public.compliance_rulesets (country_code, regulator_code)
  WHERE is_current AND is_approved AND client_workspace_id IS NULL;

-- Backfill the PAIR for the one pre-existing baseline so it is ready to approve once its wording is
-- real. Deliberately does NOT set is_approved: that rulebook's disclaimer still reads
-- "[PENDING DFSA-VALIDATED WORDING]", and approving placeholder text is the failure this column
-- exists to prevent.
UPDATE public.compliance_rulesets
   SET country_code   = 'AE',
       regulator_code = 'DFSA',
       regulator_name = 'Dubai Financial Services Authority'
 WHERE jurisdiction = 'AE-DFSA'
   AND client_workspace_id IS NULL
   AND country_code IS NULL;

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. Columns + constraints exist:
--      SELECT column_name FROM information_schema.columns
--       WHERE table_name='compliance_rulesets'
--         AND column_name IN ('is_approved','approved_at','approved_by','country_code','regulator_code','regulator_name');
--        -> 6 rows
--      SELECT conname, convalidated FROM pg_constraint
--       WHERE conrelid='public.compliance_rulesets'::regclass AND conname LIKE 'compliance_rulesets_%approved%';
--        -> both rows, convalidated = t
-- 2. NOTHING is approved yet — the dropdown must start empty (KD17: UAE regimes are approved first):
--      SELECT count(*) FROM public.compliance_rulesets WHERE is_approved;   -> 0
-- 3. The pair backfilled onto the placeholder DFSA baseline, still unapproved:
--      SELECT jurisdiction, country_code, regulator_code, is_approved
--        FROM public.compliance_rulesets WHERE jurisdiction='AE-DFSA' AND client_workspace_id IS NULL;
--        -> AE-DFSA | AE | DFSA | f
-- 4. The constraints actually refuse a bad approval (ALWAYS-ROLLED-BACK txn):
--      BEGIN;
--      UPDATE public.compliance_rulesets SET is_approved = true
--       WHERE jurisdiction='AE-DFSA' AND client_workspace_id IS NULL;      -> OK (pair is complete)
--      UPDATE public.compliance_rulesets SET regulator_name = NULL
--       WHERE jurisdiction='AE-DFSA' AND client_workspace_id IS NULL;      -> ERROR 23514
--      ROLLBACK;
--
-- ─── Approving a rulebook (the operator action, once its wording is real) ───
--      UPDATE public.compliance_rulesets
--         SET is_approved = true, approved_at = now(), approved_by = '<publisher-uuid>'
--       WHERE jurisdiction = '<KEY>' AND client_workspace_id IS NULL AND is_current;
--    The pair appears in the dropdown on the next page load. To pull it back: set is_approved=false.
