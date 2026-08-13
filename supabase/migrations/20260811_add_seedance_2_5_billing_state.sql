-- ENG-289. Manual apply only after probing the live model CHECK constraint.
-- Existing fixed-price rows remain NULL in every added column.
--
-- REQUIRED READ-ONLY PREFLIGHT — run before this file:
-- SELECT pg_get_constraintdef(oid)
-- FROM pg_constraint
-- WHERE conrelid = 'public.ai_video_generations'::regclass
--   AND conname = 'ai_video_generations_model_check';
-- Stop if that definition contains a model absent from the replacement list below.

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

-- Owners currently have INSERT/UPDATE access to their own generation rows. These fields are
-- server billing evidence, so allowed-value CHECKs are insufficient: an authenticated owner must
-- not be able to forge a valid-looking tier, token count, policy, or settlement outcome.
CREATE OR REPLACE FUNCTION public.ai_video_generations_block_client_billing_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.provider_total_tokens IS NOT NULL
        OR NEW.billing_input_tier IS NOT NULL
        OR NEW.billing_policy_version IS NOT NULL
        OR NEW.usage_reconciliation_status IS NOT NULL
        OR NEW.usage_reconciled_at IS NOT NULL
      THEN
        RAISE EXCEPTION 'AI video billing columns are server-managed'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.provider_total_tokens IS DISTINCT FROM OLD.provider_total_tokens
      OR NEW.billing_input_tier IS DISTINCT FROM OLD.billing_input_tier
      OR NEW.billing_policy_version IS DISTINCT FROM OLD.billing_policy_version
      OR NEW.usage_reconciliation_status IS DISTINCT FROM OLD.usage_reconciliation_status
      OR NEW.usage_reconciled_at IS DISTINCT FROM OLD.usage_reconciled_at
    THEN
      RAISE EXCEPTION 'AI video billing columns are server-managed'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_video_generations_block_client_billing_writes_trg
  ON public.ai_video_generations;
CREATE TRIGGER ai_video_generations_block_client_billing_writes_trg
  BEFORE INSERT OR UPDATE ON public.ai_video_generations
  FOR EACH ROW
  EXECUTE FUNCTION public.ai_video_generations_block_client_billing_writes();

REVOKE ALL ON FUNCTION public.ai_video_generations_block_client_billing_writes()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_video_generations_block_client_billing_writes()
  TO service_role;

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

COMMIT;

-- Post-apply verification (read-only):
-- SELECT conname, convalidated, pg_get_constraintdef(oid)
-- FROM pg_constraint
-- WHERE conrelid = 'public.ai_video_generations'::regclass
--   AND conname IN (
--     'ai_video_generations_model_check',
--     'ai_video_generations_provider_total_tokens_check',
--     'ai_video_generations_billing_input_tier_check',
--     'ai_video_generations_usage_reconciliation_status_check'
--   );
-- SELECT pg_get_triggerdef(oid)
-- FROM pg_trigger
-- WHERE tgname = 'ai_video_generations_block_client_billing_writes_trg';
-- SELECT
--   has_function_privilege('anon', 'public.ai_video_generations_block_client_billing_writes()', 'EXECUTE') AS anon_execute,
--   has_function_privilege('authenticated', 'public.ai_video_generations_block_client_billing_writes()', 'EXECUTE') AS authenticated_execute,
--   has_function_privilege('service_role', 'public.ai_video_generations_block_client_billing_writes()', 'EXECUTE') AS service_execute;
