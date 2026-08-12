BEGIN;

ALTER TABLE public.news
  ADD COLUMN IF NOT EXISTS research_posture text;

ALTER TABLE public.news
  DROP CONSTRAINT IF EXISTS news_research_posture_check;

ALTER TABLE public.news
  ADD CONSTRAINT news_research_posture_check
  CHECK (research_posture IS NULL OR research_posture IN ('evergreen', 'current_news'));

COMMENT ON COLUMN public.news.research_posture IS
  'Server-resolved research framing bound to a researched article for downstream generation.';

COMMIT;
