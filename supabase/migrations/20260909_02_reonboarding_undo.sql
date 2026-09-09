-- ENG-564 U3 — undoing a re-onboarding, as one action.
--
-- ENG-562 made rebuilding a live client's voice a routine staff action. Nothing was destroyed by
-- it — every replaced document survives as a version — but there was no way to put one back:
-- `LensVersionHistoryList` is read-only by an explicit decision (R25) taken when voice guides were
-- only ever generated during onboarding, before a client was live and before anything had been
-- written in that voice. That premise stopped being true the moment ENG-562 shipped.
--
-- ── Why these columns exist now and did not on 20260909_01 ──
--
-- The first migration deliberately declared NO rollback columns, because nothing wrote them and a
-- `rolled_back_at` with no writer is a field that looks like a feature. This migration adds exactly
-- what the undo path writes, and nothing else.
--
-- ── One row, two entries ──
--
-- The undo is recorded ON the re-onboarding it reverses rather than as a second
-- `workspace_reonboardings` row. A second row would need a `parts` and a `mode` of its own, and
-- neither means anything for an undo — it reverses whatever the original did, and it was not
-- chosen part by part. The history renders one undone row as two entries; the row itself is never
-- rewritten or removed, so both directions survive.
--
-- `undo_state` holds what the undo PRODUCED: the new version ids per part. Rolling back is itself
-- a new version, never a delete, so an undone re-onboarding leaves a workspace with more history
-- than it started with, not less — and `before_state`, `after_state` and `undo_state` together
-- read as the three states the client actually passed through.

BEGIN;

ALTER TABLE public.workspace_reonboardings
  ADD COLUMN IF NOT EXISTS undone_at timestamptz,
  ADD COLUMN IF NOT EXISTS undone_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS undo_state jsonb;

COMMENT ON COLUMN public.workspace_reonboardings.undone_at IS
  'ENG-564 — when this re-onboarding was undone. NULL means it still stands. Set once; the undo path refuses a row that already carries it.';
COMMENT ON COLUMN public.workspace_reonboardings.undo_state IS
  'ENG-564 — what the undo produced: the NEW version id per part. Rolling back is a new version, never a delete.';

-- A partial index over the rows the Brand Setup page actually asks for: the most recent
-- re-onboarding for a workspace that has not been undone and is worth offering an undo for.
CREATE INDEX IF NOT EXISTS workspace_reonboardings_undoable_idx
  ON public.workspace_reonboardings (client_workspace_id, created_at DESC)
  WHERE undone_at IS NULL;

COMMIT;

-- ─── Verify (after hand-apply, prod AND staging) ───
-- 1. The three columns exist and are nullable:
--      SELECT column_name, is_nullable FROM information_schema.columns
--       WHERE table_schema='public' AND table_name='workspace_reonboardings'
--         AND column_name IN ('undone_at','undone_by','undo_state');      -> 3 rows, all YES
-- 2. Nothing is retroactively marked undone:
--      SELECT count(*) FROM public.workspace_reonboardings
--       WHERE undone_at IS NOT NULL;                                      -> 0
