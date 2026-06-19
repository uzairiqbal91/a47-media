-- Story Studio M1 (part 2): source discriminators only.
-- Plan: docs/plans/2026-06-12-feat-story-studio-m1-core-wizard-plan.md
--
-- `source` on ai_image_generations + ai_video_generations so Story Studio
-- artifacts don't pollute the AI Images / AI Videos history pages
-- (both history queries filter source IS DISTINCT FROM 'story-studio').
--
-- NOTE (review fix): this file previously ALSO redefined deduct_credits with a
-- p_dedupe_id keyed on related_run_id (FK'd to runs(id)) — the FK-violating body
-- documented in docs/solutions/database-issues/deduct-credits-dedupe-fk-violation-masked-as-402.md.
-- Two same-date migrations both DROP+CREATE'd deduct_credits and lexical apply
-- order ('credit_dedupe_column' < 'story_source…') left this buggy body live.
-- The canonical, order-independent definition now lives solely in
-- 20260612_credit_dedupe_column.sql (keyed on a dedicated dedupe_id column).

-- ============================================================
-- Source discriminators (additive, nullable — existing rows untouched)
-- ============================================================

ALTER TABLE ai_image_generations ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE ai_video_generations ADD COLUMN IF NOT EXISTS source TEXT;

COMMENT ON COLUMN ai_image_generations.source IS
  'Origin feature (NULL = ai-images page; ''story-studio'' = Story Studio). History queries filter on this.';
COMMENT ON COLUMN ai_video_generations.source IS
  'Origin feature (NULL = ai-videos page; ''story-studio'' = Story Studio). History queries filter on this.';
