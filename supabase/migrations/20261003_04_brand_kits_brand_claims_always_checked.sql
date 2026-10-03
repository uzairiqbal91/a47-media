-- ENG-980 fix-up — "Always check brand claims (regulated client)".
--
-- Andre's decision 2 (2 Oct): claims about competitors, health, money or the law are always checked,
-- and EVERYTHING is checked for regulated clients (Aurum, Daman). The build read "regulated" as "has a
-- compliance jurisdiction" (`compliance_workspace_config`), which only Daman Markets (prod) has; a
-- jurisdiction also switches on the compliance-approval workflow, which Aurum has not been given.
-- This narrower switch means only "no brand claim is labelled or skipped for this brand": the brand
-- claims reader (`loadBrandClaimContext`, src/lib/brand/brand-kit-claims.ts) treats it like a
-- jurisdiction; nothing else reads it. Staff set it in Brand Setup › Rules (the route refuses anyone
-- else).
--
-- Default false: no workspace changes until staff switch it on. No backfill here — the Aurum rows are
-- set by id, separately, on each database.

alter table public.brand_kits
  add column if not exists brand_claims_always_checked boolean not null default false;

comment on column public.brand_kits.brand_claims_always_checked is
  'ENG-980: every claim about the brand stays checked (a regulated client, e.g. Aurum) without the compliance-approval workflow. Staff only.';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'brand_kits' AND column_name = 'brand_claims_always_checked';
--   -- expected: brand_claims_always_checked | boolean | NO | false
--   SELECT count(*) FROM public.brand_kits WHERE brand_claims_always_checked;
--   -- expected: 0 when applied (then 1 after the Aurum row is set)
