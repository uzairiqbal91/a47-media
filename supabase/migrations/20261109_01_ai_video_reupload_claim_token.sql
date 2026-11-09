-- Names the run that holds reupload_status = uploading.
-- Every later write matches this token, so a run that lost the claim cannot
-- change the row.
--
-- Applied on staging (tizwxetsanhgrwuzldim).
-- Production picks this up on the normal promote.

ALTER TABLE public.ai_video_generations
  ADD COLUMN IF NOT EXISTS reupload_claim_token uuid;

COMMENT ON COLUMN public.ai_video_generations.reupload_claim_token IS
  'Run that holds reupload_status = uploading. Null when the claim is free.';
