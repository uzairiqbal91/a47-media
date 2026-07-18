-- ============================================================
-- AI Image Generations table
-- For the /dashboard/ai-images page
-- Model: seedream-5-0-260128 (BytePlus Seedream 5.0 Lite)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.ai_image_generations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  prompt              TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 1000),
  negative_prompt     TEXT CHECK (char_length(negative_prompt) <= 500),
  size                TEXT NOT NULL DEFAULT '2K'
                        CHECK (size IN ('1024x1024', '1440x720', '720x1440', '2K')),
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  image_url           TEXT,
  reference_image_url TEXT,
  batch_id            UUID,
  error_message       TEXT,
  deleted_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index for user history queries
CREATE INDEX IF NOT EXISTS idx_ai_image_gens_publisher
  ON public.ai_image_generations (publisher_id, created_at DESC);

-- Index for rate-limit count query
CREATE INDEX IF NOT EXISTS idx_ai_image_gens_rate_limit
  ON public.ai_image_generations (publisher_id, status, created_at DESC);

-- Index for batch grouping
CREATE INDEX IF NOT EXISTS idx_ai_image_gens_batch
  ON public.ai_image_generations (batch_id) WHERE batch_id IS NOT NULL;

-- Reuse existing updated_at trigger function
DROP TRIGGER IF EXISTS ai_image_generations_updated_at ON public.ai_image_generations;
CREATE TRIGGER ai_image_generations_updated_at
  BEFORE UPDATE ON public.ai_image_generations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS
ALTER TABLE public.ai_image_generations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own ai images"
  ON public.ai_image_generations FOR SELECT
  USING (auth.uid() = publisher_id);

CREATE POLICY "Users can insert own ai images"
  ON public.ai_image_generations FOR INSERT
  WITH CHECK (auth.uid() = publisher_id);

CREATE POLICY "Users can update own ai images"
  ON public.ai_image_generations FOR UPDATE
  USING (auth.uid() = publisher_id)
  WITH CHECK (auth.uid() = publisher_id);

CREATE POLICY "Users can delete own ai images"
  ON public.ai_image_generations FOR DELETE
  USING (auth.uid() = publisher_id);
