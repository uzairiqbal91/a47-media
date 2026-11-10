-- ENG-1959 — save each test ad video's plan with its Ad review row, staging first.
--
-- `plan`: the `plan_ad` output the video was made from (brief with its shots, captions, spoken lines,
-- the plan prompt and the enhanced prompt). The Ad review page shows it under "How it was made".
-- Null when no plan was saved. The table's staff-only RLS policies and grants are unchanged.

ALTER TABLE public.ad_test_videos
  ADD COLUMN IF NOT EXISTS plan jsonb CHECK (plan IS NULL OR jsonb_typeof(plan) = 'object');

COMMENT ON COLUMN public.ad_test_videos.plan IS
  'ENG-1959: the plan_ad output (brief, shots, captions, spoken lines, both prompts) this test video was made from. Null when not saved.';
