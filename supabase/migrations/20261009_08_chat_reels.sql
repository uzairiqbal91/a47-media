-- ENG-1181 (B0) — chat reels: a reel made in Newsroom chat has no morning plan. It lives in the same
-- table as morning reels (same source, trim, style, costs and versions), told apart by `origin`, and
-- linked to its conversation instead of a plan item.
-- Additive in effect: every existing row is a morning reel and keeps its plan columns (the CHECK
-- below holds them to that); nothing is rewritten. Not a billing table.
BEGIN;

ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'morning';
DO $$ BEGIN
  ALTER TABLE public.editorial_reels ADD CONSTRAINT editorial_reels_origin_check CHECK (origin IN ('morning', 'chat'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS conversation_id uuid REFERENCES public.agent_conversations(id) ON DELETE SET NULL;
-- The person who asked for it in chat (a chat reel has no routine owner).
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS requested_by uuid;

ALTER TABLE public.editorial_reels ALTER COLUMN plan_item_id DROP NOT NULL;
ALTER TABLE public.editorial_reels ALTER COLUMN plan_id DROP NOT NULL;
ALTER TABLE public.editorial_reels ALTER COLUMN plan_date DROP NOT NULL;

-- A morning reel always has its plan; a chat reel never has one.
DO $$ BEGIN
  ALTER TABLE public.editorial_reels ADD CONSTRAINT editorial_reels_origin_shape CHECK (
    (origin = 'morning' AND plan_item_id IS NOT NULL AND plan_id IS NOT NULL AND plan_date IS NOT NULL)
    OR (origin = 'chat' AND plan_item_id IS NULL AND plan_id IS NULL AND plan_date IS NULL AND requested_by IS NOT NULL)
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS editorial_reels_chat_idx ON public.editorial_reels (client_workspace_id, created_at DESC) WHERE origin = 'chat';

COMMIT;
