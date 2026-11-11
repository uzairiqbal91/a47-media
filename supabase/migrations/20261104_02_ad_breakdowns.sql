-- ENG-1881 — ad breakdowns: a production recipe for one stored competitor ad.
--
-- One row per `ad_library_items` row (ENG-1875). `recipe` is the 8-part recipe as JSON: shots with
-- measured timings, transcript, on-screen text, sound, structure, ENG-1842 template match, how to
-- make each shot, and the "our version" brief (structure only, after the copy check). `summary` is
-- the readable version. Re-running a breakdown replaces the row (unique on ad_item_id).
--
-- Same rules as ad_library_items: other brands' ads, internal research, no workspace column.
-- Staff only; clients and anon can never read it. The script writes with the service role.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_breakdowns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_item_id uuid NOT NULL REFERENCES public.ad_library_items (id) ON DELETE CASCADE,
  recipe jsonb NOT NULL,
  summary text NOT NULL,
  template_id text,
  template_confidence numeric CHECK (template_confidence IS NULL OR template_confidence BETWEEN 0 AND 1),
  copy_check_passed boolean NOT NULL,
  model text NOT NULL,
  cost_usd numeric NOT NULL CHECK (cost_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_breakdowns_ad_item_uidx UNIQUE (ad_item_id)
);

ALTER TABLE public.ad_breakdowns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_breakdowns_staff_select ON public.ad_breakdowns;
CREATE POLICY ad_breakdowns_staff_select
  ON public.ad_breakdowns FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS ad_breakdowns_staff_insert ON public.ad_breakdowns;
CREATE POLICY ad_breakdowns_staff_insert
  ON public.ad_breakdowns FOR INSERT TO authenticated
  WITH CHECK (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS ad_breakdowns_staff_update ON public.ad_breakdowns;
CREATE POLICY ad_breakdowns_staff_update
  ON public.ad_breakdowns FOR UPDATE TO authenticated
  USING (public.is_staff((SELECT auth.uid())))
  WITH CHECK (public.is_staff((SELECT auth.uid())));

-- No delete policy or grant, as on ad_library_items.
REVOKE ALL ON public.ad_breakdowns FROM PUBLIC;
REVOKE ALL ON public.ad_breakdowns FROM anon;
REVOKE ALL ON public.ad_breakdowns FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ad_breakdowns TO authenticated;
GRANT ALL ON public.ad_breakdowns TO service_role;

COMMENT ON TABLE public.ad_breakdowns IS
  'ENG-1881: production recipe for one competitor ad in ad_library_items (staff only). ourVersion keeps the structure only; no competitor wording.';

COMMIT;
