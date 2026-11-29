-- ENG-2100 — universal ad lessons: one lesson for every brand's video ads, staging first.
--
-- A staff member ticks "This applies to every brand" on an Ad review Fix or Drop. The comment is
-- rewritten neutrally (no brand, product or client names) and saved here as `pending`. It changes no
-- plan or check until Andre approves it on Mission Control → Ad review → Universal lessons (the app
-- checks his signed-in account; he may approve his own). An approved lesson can be edited by him, or
-- undone (`reverted`) by any staff member. A pending one can be dismissed.
--
-- Readers (`src/lib/learning/lessons.ts`, `loadAdLessons`) read only `approved` rows: a universal
-- ban (emoji, hashtags, exclamation marks) for every video ad, a style lesson only for a brand
-- workspace. Carousels, captions, articles and chat never read this table.
--
-- Staff only through the server: RLS on, no policy, no grant to anon or authenticated. Only the
-- service role (after the app's staff check) reads or writes it. No delete: undo is `reverted`.
--
-- Not billing. Undo: DROP TABLE public.ad_universal_lessons;

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_universal_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The neutral lesson. Never a brand, product or client name (checked by the app before approval).
  rule_text text NOT NULL CHECK (char_length(btrim(rule_text)) BETWEEN 1 AND 400),
  targets text[] NOT NULL DEFAULT '{}'
    CHECK (targets <@ ARRAY['copy', 'caption', 'visual', 'topic', 'sourcing', 'format']::text[]),
  -- `{ "bans": [{ "field", "pattern" }] }`, the shape of workspace_learning_rules.check_spec.
  check_spec jsonb NOT NULL DEFAULT '{"bans": []}'::jsonb CHECK (jsonb_typeof(check_spec) = 'object'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'reverted', 'dismissed')),
  proposed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  -- The Ad review it came from. One proposal per review.
  source_review_id uuid REFERENCES public.ad_reviews(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_universal_lessons_approved_chk
    CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS ad_universal_lessons_source_review_uidx
  ON public.ad_universal_lessons (source_review_id) WHERE source_review_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ad_universal_lessons_status_idx
  ON public.ad_universal_lessons (status, created_at DESC);

ALTER TABLE public.ad_universal_lessons ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ad_universal_lessons FROM PUBLIC;
REVOKE ALL ON public.ad_universal_lessons FROM anon;
REVOKE ALL ON public.ad_universal_lessons FROM authenticated;
GRANT ALL ON public.ad_universal_lessons TO service_role;

COMMENT ON TABLE public.ad_universal_lessons IS
  'ENG-2100: universal ad lessons for every brand''s video ads. Proposed from Ad review, approved by Andre. Service role only.';

COMMIT;
