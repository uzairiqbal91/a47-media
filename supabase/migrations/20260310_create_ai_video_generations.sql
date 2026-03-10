-- ============================================================
-- AI Video Generations table
-- For the /dashboard/ai-videos page
-- Models: seedance-1-5 (BytePlus ModelArk), wan-2-6-t2v (DashScope)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.ai_video_generations (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  prompt               TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 1500),
  negative_prompt      TEXT CHECK (char_length(negative_prompt) <= 500),
  model                TEXT NOT NULL CHECK (model IN ('seedance-1-5', 'wan-2-6-t2v')),
  options              JSONB NOT NULL DEFAULT '{}',
  status               TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'cancelled')),
  external_task_id     TEXT,
  storage_path         TEXT,          -- e.g. {userId}/{videoId}.mp4 (source of truth for storage)
  video_url            TEXT,          -- derived public URL, stored for convenience
  duration_sec         INTEGER,
  error_message        TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at         TIMESTAMPTZ
);

-- Single-column index for user-scoped list queries
CREATE INDEX IF NOT EXISTS idx_ai_video_gens_user_id
  ON public.ai_video_generations(user_id);

-- Composite index for rate-limit count query (user + created_at — excludes cancelled)
CREATE INDEX IF NOT EXISTS idx_ai_video_gens_rate_limit
  ON public.ai_video_generations(user_id, status, created_at DESC);

-- Trigger to keep updated_at current
CREATE OR REPLACE FUNCTION update_ai_video_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_video_updated_at ON public.ai_video_generations;
CREATE TRIGGER ai_video_updated_at
  BEFORE UPDATE ON public.ai_video_generations
  FOR EACH ROW EXECUTE FUNCTION update_ai_video_updated_at();

ALTER TABLE public.ai_video_generations ENABLE ROW LEVEL SECURITY;

-- RLS policies: users can only see and manage their own rows
CREATE POLICY "Users can view own ai videos"
  ON public.ai_video_generations FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own ai videos"
  ON public.ai_video_generations FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own ai videos"
  ON public.ai_video_generations FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own ai videos"
  ON public.ai_video_generations FOR DELETE
  USING (auth.uid() = user_id);

-- ============================================================
-- Storage bucket: ai_videos (public)
-- Create manually in Supabase dashboard or via CLI:
--   supabase storage create ai_videos --public
-- Path pattern: {userId}/{videoId}.mp4
-- ============================================================
