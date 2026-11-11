-- ENG-1942 / ENG-2019 — approve recipes, staging first.
--
-- `ad_recipe_reviews`: staff Keep / Fix / Drop on one competitor ad's recipe (`ad_breakdowns`,
-- ENG-1881), with a comment. Only a kept recipe goes to the ad planner (plan_ad).
--
-- Append only, like `ad_reviews`: a later review supersedes an earlier one and nothing is edited.
-- The newest row per ad is the recipe's verdict.
--
-- `lines` holds the recipe's "our version" lines (hook, problem, CTA, script, on-screen text) as
-- they stand after this review. A Fix may change them; Keep and Drop carry the current lines
-- forward unchanged. So the newest row alone says what was approved. Null means the recipe's own
-- lines, unedited.
--
-- `recipe_updated_at` is the recipe's `updated_at` when it was reviewed. If the recipe is rebuilt
-- after a Keep, the Keep no longer counts until someone checks the new version.
--
-- Staff only. No update or delete policy or grant: removing a row is an admin action. Deleting the
-- recipe removes its reviews; deleting a staff user keeps the review and clears who wrote it.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_recipe_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_item_id uuid NOT NULL REFERENCES public.ad_breakdowns (ad_item_id) ON DELETE CASCADE,
  verdict text NOT NULL CHECK (verdict IN ('keep', 'fix', 'drop')),
  comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 4000),
  lines jsonb CHECK (lines IS NULL OR jsonb_typeof(lines) = 'object'),
  recipe_updated_at timestamptz NOT NULL,
  reviewer_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ad_recipe_reviews_ad_idx
  ON public.ad_recipe_reviews (ad_item_id, created_at DESC);

ALTER TABLE public.ad_recipe_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_recipe_reviews_staff_select ON public.ad_recipe_reviews;
CREATE POLICY ad_recipe_reviews_staff_select
  ON public.ad_recipe_reviews FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

-- A staff member writes reviews as themselves only.
DROP POLICY IF EXISTS ad_recipe_reviews_staff_insert ON public.ad_recipe_reviews;
CREATE POLICY ad_recipe_reviews_staff_insert
  ON public.ad_recipe_reviews FOR INSERT TO authenticated
  WITH CHECK (public.is_staff((SELECT auth.uid())) AND reviewer_id = (SELECT auth.uid()));

REVOKE ALL ON public.ad_recipe_reviews FROM PUBLIC;
REVOKE ALL ON public.ad_recipe_reviews FROM anon;
REVOKE ALL ON public.ad_recipe_reviews FROM authenticated;
GRANT SELECT, INSERT ON public.ad_recipe_reviews TO authenticated;
GRANT ALL ON public.ad_recipe_reviews TO service_role;

COMMENT ON TABLE public.ad_recipe_reviews IS
  'ENG-1942: staff keep / fix / drop reviews of competitor ad recipes (ad_breakdowns). Append only; the newest row per ad is the verdict and holds the approved lines. Only kept recipes go to the ad planner.';

COMMIT;
