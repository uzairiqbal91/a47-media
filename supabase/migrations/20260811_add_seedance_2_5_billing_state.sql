-- ENG-289. Manual apply only after probing the live model CHECK constraint.
-- Existing fixed-price rows remain NULL in every added column.

BEGIN;

ALTER TABLE public.ai_video_generations
  ADD COLUMN IF NOT EXISTS provider_total_tokens bigint,
  ADD COLUMN IF NOT EXISTS billing_input_tier text,
  ADD COLUMN IF NOT EXISTS billing_policy_version text,
  ADD COLUMN IF NOT EXISTS usage_reconciliation_status text,
  ADD COLUMN IF NOT EXISTS usage_reconciled_at timestamptz;

ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_provider_total_tokens_check,
  ADD CONSTRAINT ai_video_generations_provider_total_tokens_check
    CHECK (provider_total_tokens IS NULL OR provider_total_tokens > 0) NOT VALID,
  DROP CONSTRAINT IF EXISTS ai_video_generations_billing_input_tier_check,
  ADD CONSTRAINT ai_video_generations_billing_input_tier_check
    CHECK (billing_input_tier IS NULL OR billing_input_tier IN (
      'with-reference-video',
      'without-reference-video'
    )) NOT VALID,
  DROP CONSTRAINT IF EXISTS ai_video_generations_usage_reconciliation_status_check,
  ADD CONSTRAINT ai_video_generations_usage_reconciliation_status_check
    CHECK (usage_reconciliation_status IS NULL OR usage_reconciliation_status IN (
      'pending',
      'applied',
      'no-adjustment',
      'absorbed-overage',
      'missing-usage',
      'retryable-error'
    )) NOT VALID;

ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_provider_total_tokens_check,
  VALIDATE CONSTRAINT ai_video_generations_billing_input_tier_check,
  VALIDATE CONSTRAINT ai_video_generations_usage_reconciliation_status_check;

-- STOP before this statement if the preflight definition contains a value absent below.
-- Preserve any live-only value before applying; production SQL may have been applied manually.
ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;

ALTER TABLE public.ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check CHECK (
    model IN (
      'seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast', 'seedance-2-0-mini', 'seedance-2-5',
      'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v',
      'happyhorse-1.0-t2v', 'happyhorse-1.0-i2v', 'happyhorse-1.0-r2v', 'happyhorse-1.0-video-edit',
      'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v',
      'gemini-omni-flash',
      'kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni', 'kling-3-0-motion'
    )
  ) NOT VALID;

ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_model_check;

-- Required read-only preflight:
-- SELECT pg_get_constraintdef(oid)
-- FROM pg_constraint
-- WHERE conrelid = 'ai_video_generations'::regclass
--   AND conname = 'ai_video_generations_model_check';

COMMIT;
