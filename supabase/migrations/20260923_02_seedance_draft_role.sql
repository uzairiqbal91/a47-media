-- Seedance 2.5 draft mode. The role and the preview task id are server-owned.
-- An owner can edit options, so the queue must not trust options for this.
--
-- Apply on staging before the app that reads these columns. Production gets this
-- file by hand before a staging → main promote. Deploy does not run migrations.

BEGIN;

ALTER TABLE public.ai_video_generations
  ADD COLUMN IF NOT EXISTS seedance_draft_role text,
  ADD COLUMN IF NOT EXISTS seedance_draft_task_id text;

ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_seedance_draft_role_check,
  ADD CONSTRAINT ai_video_generations_seedance_draft_role_check
    CHECK (
      seedance_draft_role IS NULL
      OR seedance_draft_role IN ('preview', 'final')
    ) NOT VALID,
  DROP CONSTRAINT IF EXISTS ai_video_generations_seedance_draft_shape_check,
  ADD CONSTRAINT ai_video_generations_seedance_draft_shape_check
    CHECK (
      -- parent_video_id is not required here. That column's foreign key clears it
      -- when the preview row is deleted (ON DELETE SET NULL). Requiring it would
      -- make that delete fail. The task id is what keeps the take locked.
      (seedance_draft_role IS DISTINCT FROM 'final'
        OR seedance_draft_task_id IS NOT NULL)
      AND (seedance_draft_role IS DISTINCT FROM 'preview'
        OR seedance_draft_task_id IS NULL)
    ) NOT VALID;

ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_seedance_draft_role_check,
  VALIDATE CONSTRAINT ai_video_generations_seedance_draft_shape_check;

-- One live or finished 1080p per preview. A failed final does not hold the slot.
CREATE UNIQUE INDEX IF NOT EXISTS ai_video_generations_one_seedance_draft_final
  ON public.ai_video_generations (parent_video_id)
  WHERE seedance_draft_role = 'final'
    AND status IN ('pending', 'processing', 'downloading', 'completed');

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
        OR NEW.seedance_draft_role IS NOT NULL
        OR NEW.seedance_draft_task_id IS NOT NULL
      THEN
        RAISE EXCEPTION 'AI video billing columns are server-managed'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.provider_total_tokens IS DISTINCT FROM OLD.provider_total_tokens
      OR NEW.billing_input_tier IS DISTINCT FROM OLD.billing_input_tier
      OR NEW.billing_policy_version IS DISTINCT FROM OLD.billing_policy_version
      OR NEW.usage_reconciliation_status IS DISTINCT FROM OLD.usage_reconciliation_status
      OR NEW.usage_reconciled_at IS DISTINCT FROM OLD.usage_reconciled_at
      OR NEW.seedance_draft_role IS DISTINCT FROM OLD.seedance_draft_role
      OR NEW.seedance_draft_task_id IS DISTINCT FROM OLD.seedance_draft_task_id
      OR (
        (OLD.seedance_draft_role = 'final' OR NEW.seedance_draft_role = 'final')
        AND NEW.parent_video_id IS DISTINCT FROM OLD.parent_video_id
        AND NOT (
          NEW.parent_video_id IS NULL
          AND OLD.parent_video_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.ai_video_generations AS preview
            WHERE preview.id = OLD.parent_video_id
          )
        )
      )
    THEN
      RAISE EXCEPTION 'AI video billing columns are server-managed'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
