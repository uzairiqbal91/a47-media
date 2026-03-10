-- ============================================================
-- AI Video Generations table
-- For the /dashboard/ai-videos page
-- Models: seedance-1-5 (BytePlus ModelArk), wan-2-6-t2v (DashScope)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.ai_video_generations (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  prompt               TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 1500),
  negative_prompt      TEXT CHECK (char_length(negative_prompt) <= 500),
  model                TEXT NOT NULL CHECK (model IN ('seedance-1-5', 'wan-2-6-t2v')),
  options              JSONB NOT NULL DEFAULT '{}',
  status               TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'cancelled')),
  external_task_id     TEXT,
  storage_path         TEXT,          -- e.g. {publisherId}/{videoId}.mp4 (source of truth for storage)
  video_url            TEXT,          -- derived public URL, stored for convenience
  duration_sec         INTEGER,
  error_message        TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at         TIMESTAMPTZ
);

-- Index for user-scoped list queries
CREATE INDEX IF NOT EXISTS idx_ai_video_gens_publisher_id
  ON public.ai_video_generations(publisher_id);

-- Composite index for rate-limit count query (publisher + created_at)
CREATE INDEX IF NOT EXISTS idx_ai_video_gens_rate_limit
  ON public.ai_video_generations(publisher_id, status, created_at DESC);

-- Reuse existing updated_at trigger function (from brand-rag-setup migration).
-- CREATE OR REPLACE is idempotent — safe to run even if function already exists.
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ai_video_generations_updated_at ON public.ai_video_generations;
CREATE TRIGGER ai_video_generations_updated_at
  BEFORE UPDATE ON public.ai_video_generations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS
ALTER TABLE public.ai_video_generations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own ai videos"
  ON public.ai_video_generations FOR SELECT
  USING (auth.uid() = publisher_id);

CREATE POLICY "Users can insert own ai videos"
  ON public.ai_video_generations FOR INSERT
  WITH CHECK (auth.uid() = publisher_id);

CREATE POLICY "Users can update own ai videos"
  ON public.ai_video_generations FOR UPDATE
  USING (auth.uid() = publisher_id)
  WITH CHECK (auth.uid() = publisher_id);

CREATE POLICY "Users can delete own ai videos"
  ON public.ai_video_generations FOR DELETE
  USING (auth.uid() = publisher_id);

-- ============================================================
-- Storage bucket: ai_videos (public)
-- Create manually in Supabase dashboard:
--   Bucket name: ai_videos, Public: ON
-- Path pattern: {publisherId}/{videoId}.mp4
-- ============================================================
