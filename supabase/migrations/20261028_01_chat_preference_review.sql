-- ENG-1589. A person can keep or remove each new desk habit.
-- ENG-1450. The learning run already stores the habits it changed.
--
-- Apply status: NOT applied by this branch. HAND-RUN on a branch database
-- for proof. Do not run this on staging or production from the PR that
-- adds it. Idempotent.
--
-- New rows start pending. Rows already on the desk are kept, and rows
-- that were already removed stay removed, so opening Learned does not
-- ask someone to review the whole history.
--
-- Until it is applied the app still runs:
--   * the prompt filter retries without review_status
--   * a missing column skips keep, auto-keep, and the 24h card
--   * remove and undo still use removed_at

BEGIN;

ALTER TABLE public.workspace_chat_preferences
  ADD COLUMN IF NOT EXISTS review_status text;

ALTER TABLE public.workspace_chat_preferences
  ADD COLUMN IF NOT EXISTS decided_at timestamptz;

ALTER TABLE public.workspace_chat_preferences
  ADD COLUMN IF NOT EXISTS decided_by uuid;

ALTER TABLE public.workspace_chat_preferences
  DROP CONSTRAINT IF EXISTS workspace_chat_preferences_decided_by_fkey;

ALTER TABLE public.workspace_chat_preferences
  ADD CONSTRAINT workspace_chat_preferences_decided_by_fkey
  FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL;

UPDATE public.workspace_chat_preferences
SET review_status = CASE
  WHEN removed_at IS NOT NULL THEN 'removed'
  ELSE 'kept'
END
WHERE review_status IS NULL;

ALTER TABLE public.workspace_chat_preferences
  ALTER COLUMN review_status SET DEFAULT 'pending';

ALTER TABLE public.workspace_chat_preferences
  ALTER COLUMN review_status SET NOT NULL;

ALTER TABLE public.workspace_chat_preferences
  DROP CONSTRAINT IF EXISTS workspace_chat_preferences_review_status_check;

ALTER TABLE public.workspace_chat_preferences
  ADD CONSTRAINT workspace_chat_preferences_review_status_check
  CHECK (review_status IN ('pending', 'kept', 'removed'));

COMMENT ON COLUMN public.workspace_chat_preferences.review_status IS
  'ENG-1589. pending until a person keeps or removes it. kept is also the default after 24 hours with no answer. removed is a decision, paired with removed_at.';

COMMENT ON COLUMN public.workspace_chat_preferences.decided_at IS
  'ENG-1589. When the habit was kept or removed. Null on rows backfilled as already in use.';

COMMENT ON COLUMN public.workspace_chat_preferences.decided_by IS
  'ENG-1589. The person who chose. Null when the 24 hour default kept it, or when a tidy-up removed it.';

CREATE INDEX IF NOT EXISTS workspace_chat_preferences_pending_review_idx
  ON public.workspace_chat_preferences (client_workspace_id, created_at)
  WHERE review_status = 'pending' AND removed_at IS NULL;

ALTER TABLE public.workspace_chat_preference_runs
  ADD COLUMN IF NOT EXISTS review_prompt_answered_at timestamptz;

ALTER TABLE public.workspace_chat_preference_runs
  ADD COLUMN IF NOT EXISTS review_prompt_dismissed_at timestamptz;

COMMENT ON COLUMN public.workspace_chat_preference_runs.review_prompt_answered_at IS
  'ENG-1589. Set when the person answers the 24 hour card. Null until then.';

COMMENT ON COLUMN public.workspace_chat_preference_runs.review_prompt_dismissed_at IS
  'ENG-1589. Set when the person dismisses the 24 hour card without a per-habit choice.';

COMMENT ON COLUMN public.workspace_chat_preference_runs.added IS
  'Habits this run kept that the run itself had just written. The full list, with id and rule_text.';

COMMENT ON COLUMN public.workspace_chat_preference_runs.merged IS
  'Pairs collapsed as exact, normalized, or semantic duplicates. The full list.';

COMMENT ON COLUMN public.workspace_chat_preference_runs.dropped IS
  'Habits removed to keep the desk near 8 lines. Explicit habits are not in this list. The full list.';

COMMIT;
