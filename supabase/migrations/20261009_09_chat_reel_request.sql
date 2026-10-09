-- ENG-1182 (B1) — a chat reel's request, its usage charge (to refund one that comes to nothing), and
-- which of its two background steps it is in: 'finding' (search, watch, choose) then 'making'
-- (the same maker as the morning's). Additive only; editorial_reels is not a billing table (the
-- charge itself lives in workspace_usage_events; this keeps its reference for the refund).
BEGIN;

ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS chat_request jsonb;
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS chat_charge jsonb;
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS chat_stage text;
DO $$ BEGIN
  ALTER TABLE public.editorial_reels ADD CONSTRAINT editorial_reels_chat_stage_check CHECK (chat_stage IS NULL OR chat_stage IN ('finding', 'making'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;
