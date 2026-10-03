-- ENG-980 (PR 3) — "What we can say about ourselves": the brand's approved claims, in Brand Kit.
--
-- Andre's decision 5 (2 Oct): a scheduled run may use only these claims about the brand, because a
-- person approved them when adding them, and it follows the client's normal approval setting. The
-- list is written by the team in Brand Setup (POST /api/w/[workspaceId]/brand-kit: the workspace's
-- owner or staff, never an external reviewer) and read by the server: the writer is told the list, ENG-987's invention check
-- counts its words as given, and the publish-time claim check skips a sentence that IS one of them.
-- A claim about a competitor, health, money or the law, and every claim of a regulated client, stays
-- checked even when it is on the list (`src/lib/content/brand-claims.ts`).
--
-- A JSON array of strings, at most 30 (the route also caps each at 300 characters). Default empty:
-- no workspace changes behaviour until someone adds a claim. No data backfill.

alter table public.brand_kits
  add column if not exists brand_claims jsonb not null default '[]'::jsonb;

alter table public.brand_kits
  drop constraint if exists brand_kits_brand_claims_shape_check;
alter table public.brand_kits
  add constraint brand_kits_brand_claims_shape_check
  check (jsonb_typeof(brand_claims) = 'array' and jsonb_array_length(brand_claims) <= 30);

comment on column public.brand_kits.brand_claims is
  'ENG-980: what the brand may say about itself (approved by the team). Array of strings, max 30. Scheduled runs use only these claims; competitor, health, money, legal and regulated-client claims stay checked.';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'brand_kits' AND column_name = 'brand_claims';
--   -- expected: brand_claims | jsonb | NO | '[]'::jsonb
--   SELECT conname FROM pg_constraint WHERE conname = 'brand_kits_brand_claims_shape_check';
--   -- expected: 1 row
--   SELECT count(*) FROM public.brand_kits WHERE brand_claims <> '[]'::jsonb;
--   -- expected: 0 on the day it is applied
