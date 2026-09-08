BEGIN;

ALTER TABLE public.publishers
  ADD COLUMN creator_onboarding_completed_at timestamptz,
  ADD COLUMN preferred_creation_mode text
    CHECK (preferred_creation_mode IN ('image', 'video', 'voice'));

-- Existing publishers predate this first-run flow and must never be sent through it.
-- There is deliberately no non-null default: future signup-trigger rows stay incomplete.
UPDATE public.publishers
SET creator_onboarding_completed_at = now()
WHERE creator_onboarding_completed_at IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.publishers
    WHERE creator_onboarding_completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'creator onboarding backfill left existing publishers incomplete';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'publishers'
      AND column_name = 'creator_onboarding_completed_at'
      AND column_default IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'creator_onboarding_completed_at must not have a default';
  END IF;
END $$;

COMMIT;
