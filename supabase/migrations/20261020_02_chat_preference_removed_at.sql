-- ENG-1496. Soft-remove a desk habit.
--
-- A hard delete let the nightly dream write the same line back from chats
-- that already existed. `removed_at` keeps the row so dream and nap leave it
-- alone until a chat newer than the removal states it again.
--
-- Apply status: NOT applied by this branch. Hand-run later on staging, then
-- production. Additive only: one nullable column and a partial index.
-- Existing rows stay active (NULL).
--
-- Until this column exists, reads still return every habit (the loader
-- retries without the filter). Remove refuses rather than hard-deleting.

BEGIN;

ALTER TABLE public.workspace_chat_preferences
  ADD COLUMN IF NOT EXISTS removed_at timestamptz;

COMMENT ON COLUMN public.workspace_chat_preferences.removed_at IS
  'ENG-1496. Set when a person removes the habit. Null means active. Dream and nap may clear it only when a chat newer than this time states the habit again.';

CREATE INDEX IF NOT EXISTS workspace_chat_preferences_active_idx
  ON public.workspace_chat_preferences (client_workspace_id, created_at DESC)
  WHERE removed_at IS NULL;

COMMIT;
