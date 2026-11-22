-- ENG-2255. PRODUCTION BILLING MIGRATION (it backs a price offer): Andre's explicit written
-- approval is required before applying this to production, even after staging has passed.
--
-- One row per person who was offered Editor at half price when their free week ran out. The row
-- is written once, the first time they reach the wall while eligible, so:
--   * the offer is once per person (a later week finds the row and never opens a new window), and
--   * the 48-hour window is anchored to started_at, not to usage_allowances.limit_reached_at,
--     which a refund clears and the next charge stamps again.
-- Service role only: the app reads and writes it through src/lib/billing/wall-offer.ts.
-- Undo: DROP TABLE public.wall_offers;
BEGIN;

CREATE TABLE IF NOT EXISTS public.wall_offers (
  publisher_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.wall_offers IS
  'ENG-2255: when a free user was first offered Editor at half price (48 hours from started_at). One row per person, written once. Service role only.';

ALTER TABLE public.wall_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.wall_offers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.wall_offers TO service_role;

COMMIT;
