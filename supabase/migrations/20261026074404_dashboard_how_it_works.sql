BEGIN;

ALTER TABLE public.publishers
  ADD COLUMN dashboard_how_it_works_dismissed_at timestamptz;

COMMENT ON COLUMN public.publishers.dashboard_how_it_works_dismissed_at IS
  'ENG-1252: account-level dashboard guide dismissal. NULL means unseen, including existing accounts. Separate from signup onboarding.';

COMMIT;
