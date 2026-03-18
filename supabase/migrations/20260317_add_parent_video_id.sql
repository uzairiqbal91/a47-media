ALTER TABLE public.ai_video_generations
  ADD COLUMN parent_video_id UUID REFERENCES public.ai_video_generations(id) ON DELETE SET NULL;

CREATE INDEX idx_ai_video_generations_parent_video_id
  ON public.ai_video_generations(parent_video_id)
  WHERE parent_video_id IS NOT NULL;
