-- ENG-1862 — "Take back approval" on a Today story.
--
-- A person approved a story by accident (the morning Confirm, "Looks right — post it", or a refresh's
-- Approve) and wants it back waiting for a check, not cancelled. The piece's own `review_status` is
-- reset too, but a story taken back while it is still being MADE has no piece yet, and the plan's
-- approval stamp would approve that piece the moment it lands. So the story itself carries who took
-- the approval back and when: the stamp skips such a story, the making step holds it as soon as it is
-- made, and the publish sweep holds it at its slot. A person approving it again clears both columns.
--
-- Two nullable columns, no default, no backfill: every existing row reads "not taken back".
-- Not a billing table.

BEGIN;

ALTER TABLE public.daily_plan_items
  ADD COLUMN IF NOT EXISTS approval_taken_back_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_taken_back_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.daily_plan_items.approval_taken_back_at IS
  'ENG-1862 — when a person took back this story''s approval. Set: the story never posts until a person approves it again (which clears it).';
COMMENT ON COLUMN public.daily_plan_items.approval_taken_back_by IS
  'ENG-1862 — who took back this story''s approval.';

COMMIT;
