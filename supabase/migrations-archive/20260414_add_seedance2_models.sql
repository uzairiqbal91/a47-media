-- Add Seedance 2.0 + Fast to the model CHECK constraint
ALTER TABLE ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check
  CHECK (model IN ('seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast', 'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v'));
