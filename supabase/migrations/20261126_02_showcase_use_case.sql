-- ENG-1316 Part A: a use-case label on each Showcase post.
-- Home builds its sections from it (UGC, Product showcases, Fashion & lifestyle,
-- Cinematic storytelling). A post with no label goes in "More from A47" at the bottom.
-- The list lives in src/lib/dashboard/showcase-use-cases.ts; keep the two in step.
-- Additive and nullable: existing rows keep working and stay unlabelled.

ALTER TABLE public.showcase_intake
  ADD COLUMN IF NOT EXISTS use_case text;

ALTER TABLE public.showcase_intake DROP CONSTRAINT IF EXISTS showcase_intake_use_case_check;
ALTER TABLE public.showcase_intake
  ADD CONSTRAINT showcase_intake_use_case_check
  CHECK (use_case IS NULL OR use_case IN ('ugc', 'product', 'fashion', 'cinematic'));

COMMENT ON COLUMN public.showcase_intake.use_case IS
  'ENG-1316: Home section for a published post. NULL = "More from A47".';

-- Check after applying:
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--    WHERE table_name = 'showcase_intake' AND column_name = 'use_case';
--   Expected: one row, text, YES.
