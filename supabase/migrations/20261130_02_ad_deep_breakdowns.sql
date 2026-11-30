-- ENG-2480 parts 5–6 — the deep breakdown of each competitor ad (ENG-2008 item 5): the video, the
-- visuals, the sound, what was said and a summary, each judgement with a confidence and a why, plus
-- web sources for cultural references, the sound's meaning and an AI-found song.
--
-- One row per ad, replaced when it is re-run (`version` says which prompt made it). Written by
-- scripts/ad-research/deep-breakdown.mjs with the service role; staff read it on the Ads page. Kept
-- out of `ad_library_items.labels` on purpose: labels is read for every row of every list and search,
-- and only a few small filter tags (labels.deep) are needed there.

CREATE TABLE IF NOT EXISTS public.ad_deep_breakdowns (
  ad_item_id uuid PRIMARY KEY REFERENCES public.ad_library_items (id) ON DELETE CASCADE,
  version integer NOT NULL,
  breakdown jsonb NOT NULL,
  model text,
  cost_usd numeric(12, 6),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ad_deep_breakdowns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_deep_breakdowns_staff_select ON public.ad_deep_breakdowns;
CREATE POLICY ad_deep_breakdowns_staff_select
  ON public.ad_deep_breakdowns FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

REVOKE ALL ON public.ad_deep_breakdowns FROM PUBLIC;
REVOKE ALL ON public.ad_deep_breakdowns FROM anon;
REVOKE ALL ON public.ad_deep_breakdowns FROM authenticated;
GRANT SELECT ON public.ad_deep_breakdowns TO authenticated;
GRANT ALL ON public.ad_deep_breakdowns TO service_role;

COMMENT ON TABLE public.ad_deep_breakdowns IS
  'ENG-2480: the deep breakdown of each competitor ad (staff only). Web text in it is untrusted data from outside.';
