-- ENG-2006 — ad lessons stay in ads, staging first.
--
-- `workspace_learning_rules.scope`: who reads a lesson. `all` (the default, every existing reader:
-- carousels, captions, articles, the slide painter, chat, the morning pack, the lesson checks) or
-- `ads` (a lesson from an Ad review comment, read only by the video-ad paths: `plan_ad` and its
-- Enhance step). Readers filter in `fetchActiveLessonRows`; without this column they read as before.
--
-- The one-active-lesson-per-text rule becomes per scope, so the same words can be a carousel lesson
-- and an ad lesson without colliding. Every existing row is `all` until the backfill below, so the
-- new unique index cannot fail where the old one held.
--
-- Backfill: rows whose evidence or key shows an Ad review rejection (`ad-review:<review id>`) become
-- `ads`. Before running it, snapshot the rows (staging: see ENG-2006's "Staging DB scope" comment).
-- No other column changes. The undo puts every row back to how readers saw it before:
--   UPDATE public.workspace_learning_rules SET scope = 'all' WHERE scope = 'ads';
-- and, to remove the column entirely, restore the old index first:
--   CREATE UNIQUE INDEX workspace_learning_rules_active_key_uidx ON public.workspace_learning_rules (client_workspace_id, rule_key) WHERE status = 'applied';
--   DROP INDEX public.workspace_learning_rules_active_scope_key_uidx;
--   ALTER TABLE public.workspace_learning_rules DROP COLUMN scope;
-- Not billing.

BEGIN;

ALTER TABLE public.workspace_learning_rules
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'all';

ALTER TABLE public.workspace_learning_rules DROP CONSTRAINT IF EXISTS workspace_learning_rules_scope_check;
ALTER TABLE public.workspace_learning_rules
  ADD CONSTRAINT workspace_learning_rules_scope_check CHECK (scope IN ('all', 'ads'));

CREATE UNIQUE INDEX IF NOT EXISTS workspace_learning_rules_active_scope_key_uidx
  ON public.workspace_learning_rules (client_workspace_id, scope, rule_key)
  WHERE status = 'applied';
DROP INDEX IF EXISTS public.workspace_learning_rules_active_key_uidx;

UPDATE public.workspace_learning_rules
SET scope = 'ads'
WHERE scope = 'all'
  AND (rule_key LIKE 'ad-review:%' OR evidence::text LIKE '%"rejection_key": "ad-review:%');

COMMENT ON COLUMN public.workspace_learning_rules.scope IS
  'ENG-2006: who reads the lesson. all = every non-ad reader; ads = Ad review lessons, read only by plan_ad and its Enhance step.';

COMMIT;
