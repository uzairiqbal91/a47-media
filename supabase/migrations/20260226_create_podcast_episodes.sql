-- ============================================
-- PODCAST EPISODES: Multi-news roundup podcast
-- ============================================

-- podcast_episodes table
CREATE TABLE IF NOT EXISTS public.podcast_episodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lens_version_id UUID REFERENCES public.lens_versions(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'generating_script', 'synthesizing_audio', 'completed', 'failed')),
  script_json JSONB,
  storage_path TEXT,
  error_message TEXT,
  host_voice TEXT NOT NULL DEFAULT 'Cherry',
  guest_voice TEXT NOT NULL DEFAULT 'Neil',
  tts_provider TEXT NOT NULL DEFAULT 'dashscope',
  word_count INTEGER,
  estimated_duration_seconds INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

-- Join table for episode <-> articles
CREATE TABLE IF NOT EXISTS public.podcast_episode_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES public.podcast_episodes(id) ON DELETE CASCADE,
  news_id UUID NOT NULL,  -- References news.news_id (the actual PK); no FK since news table managed externally
  display_order INTEGER NOT NULL DEFAULT 0
);

-- Indexes
CREATE INDEX idx_podcast_episodes_publisher ON public.podcast_episodes(publisher_id);
CREATE INDEX idx_podcast_episodes_status ON public.podcast_episodes(status);
CREATE INDEX idx_podcast_episode_articles_episode ON public.podcast_episode_articles(episode_id);

-- RLS
ALTER TABLE public.podcast_episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.podcast_episode_articles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own episodes"
  ON public.podcast_episodes FOR SELECT
  USING (auth.uid() = publisher_id);

CREATE POLICY "Users can insert own episodes"
  ON public.podcast_episodes FOR INSERT
  WITH CHECK (auth.uid() = publisher_id);

CREATE POLICY "Users can update own episodes"
  ON public.podcast_episodes FOR UPDATE
  USING (auth.uid() = publisher_id);

CREATE POLICY "Users can delete own episodes"
  ON public.podcast_episodes FOR DELETE
  USING (auth.uid() = publisher_id);

-- Episode articles inherit access through episode ownership
CREATE POLICY "Users can view own episode articles"
  ON public.podcast_episode_articles FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.podcast_episodes
      WHERE id = episode_id AND publisher_id = auth.uid()
    )
  );

-- Service role manages episode articles (inserted during generation)
CREATE POLICY "Service role can manage episode articles"
  ON public.podcast_episode_articles FOR ALL
  USING (true)
  WITH CHECK (true);
