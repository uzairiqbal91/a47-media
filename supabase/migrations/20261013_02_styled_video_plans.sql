-- ENG-1269 (V5, parent ENG-1264) — a style-matched video asked for in chat lives on its chat reel row
-- (origin 'chat'): `styled` holds what was asked (format, stories, subtitles, style), the plan a person
-- approves (pages: headline, words, sources, chosen clip and alternates) and the charge hold. A legacy
-- chat reel has `styled` NULL and is unchanged.
--
-- Two more chat stages: 'planning' (the background plan job: research and clip hunt) and 'plan_ready'
-- (the plan waits for a person's approval, at most 24 hours; then it expires and is refunded).
--
-- Additive; service-role only, as the table already is.

BEGIN;

ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS styled jsonb;

ALTER TABLE public.editorial_reels DROP CONSTRAINT IF EXISTS editorial_reels_chat_stage_check;
ALTER TABLE public.editorial_reels ADD CONSTRAINT editorial_reels_chat_stage_check
  CHECK (chat_stage IS NULL OR chat_stage IN ('finding', 'making', 'planning', 'plan_ready'));

-- A styled request is always a chat request.
ALTER TABLE public.editorial_reels DROP CONSTRAINT IF EXISTS editorial_reels_styled_chat_only;
ALTER TABLE public.editorial_reels ADD CONSTRAINT editorial_reels_styled_chat_only CHECK (styled IS NULL OR origin = 'chat');

COMMIT;
