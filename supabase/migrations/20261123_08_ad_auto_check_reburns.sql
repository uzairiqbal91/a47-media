-- ENG-2267 — the ads fix loop: a captions fail re-burns the captions on the same video once.
-- Staging first.
--
-- `ad_auto_checks.reburns`: caption re-burns done on this ad, counted BEFORE the burn is queued. The
-- database refuses a 2nd, like it refuses a 3rd remake. Each re-burn costs A47 one more ad check
-- (staff brands only); `spent_cents` and its cap are unchanged.
--
-- Not billing: no credits, usage, plans, prices or quotes are changed. Idempotent.

BEGIN;

ALTER TABLE public.ad_auto_checks
  ADD COLUMN IF NOT EXISTS reburns smallint NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ad_auto_checks_reburns_range') THEN
    ALTER TABLE public.ad_auto_checks
      ADD CONSTRAINT ad_auto_checks_reburns_range CHECK (reburns BETWEEN 0 AND 1);
  END IF;
END
$$;

COMMIT;
