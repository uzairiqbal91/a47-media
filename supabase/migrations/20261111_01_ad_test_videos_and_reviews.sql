-- ENG-1891 — the Ad review page, staging first.
--
-- `ad_test_videos`: one row per test ad video we made (ENG-1832), pointing at its generation, its
-- test-brand workspace, and the competitor ad it copied (ENG-1875). It carries the ENG-1832 AI check
-- (`reviewAdVideo` output) and what the video cost. ENG-1832 inserts a row after each video is made.
--
-- `ad_reviews`: Andre's feedback on one test video: keep / fix / drop, "would I stop scrolling for
-- this?", and a comment. Append only: a later review supersedes an earlier one, nothing is edited.
-- The review's workspace must be its video's workspace (composite foreign key), so a review can never
-- land on another brand. ENG-1843's MCP tool reads and writes this same table.
--
-- Staff only, like `ad_library_items`. No delete policy or grant: removing a row is an admin action.
--
-- Foreign keys must not block cleanup. Deleting a Studio video clears `video_generation_id` and
-- keeps the review row (the page already shows a video with no file). Deleting a test-brand
-- workspace removes its videos and reviews. Deleting a staff user keeps the review and clears
-- who wrote it.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_test_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_generation_id uuid REFERENCES public.ai_video_generations(id) ON DELETE SET NULL,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  brand_category text NOT NULL CHECK (brand_category IN ('coffee', 'sneakers', 'skincare')),
  source_ad_item_id uuid REFERENCES public.ad_library_items(id) ON DELETE SET NULL,
  template text NOT NULL CHECK (char_length(template) BETWEEN 1 AND 100),
  hook text NOT NULL CHECK (char_length(hook) BETWEEN 1 AND 500),
  -- The ENG-1832 `AdReview`: { checks: { brand|hook|offer|cta|length|captions: { pass, reason } }, overall, reason, ... }.
  -- Null until the check has run.
  ai_check jsonb CHECK (ai_check IS NULL OR jsonb_typeof(ai_check) = 'object'),
  -- Generation plus the check and any other paid call. Null means unknown, never 0.
  cost_usd numeric CHECK (cost_usd IS NULL OR cost_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_test_videos_generation_uidx UNIQUE (video_generation_id),
  CONSTRAINT ad_test_videos_id_workspace_uidx UNIQUE (id, client_workspace_id)
);

CREATE INDEX IF NOT EXISTS ad_test_videos_category_idx
  ON public.ad_test_videos (brand_category, created_at);

CREATE TABLE IF NOT EXISTS public.ad_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_test_video_id uuid NOT NULL,
  client_workspace_id uuid NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('keep', 'fix', 'drop')),
  stop_scrolling boolean NOT NULL,
  comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 4000),
  reviewer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_reviews_video_workspace_fkey FOREIGN KEY (ad_test_video_id, client_workspace_id)
    REFERENCES public.ad_test_videos (id, client_workspace_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ad_reviews_video_idx
  ON public.ad_reviews (ad_test_video_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ad_reviews_workspace_idx
  ON public.ad_reviews (client_workspace_id, created_at DESC);

ALTER TABLE public.ad_test_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_test_videos_staff_select ON public.ad_test_videos;
CREATE POLICY ad_test_videos_staff_select
  ON public.ad_test_videos FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS ad_test_videos_staff_insert ON public.ad_test_videos;
CREATE POLICY ad_test_videos_staff_insert
  ON public.ad_test_videos FOR INSERT TO authenticated
  WITH CHECK (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS ad_test_videos_staff_update ON public.ad_test_videos;
CREATE POLICY ad_test_videos_staff_update
  ON public.ad_test_videos FOR UPDATE TO authenticated
  USING (public.is_staff((SELECT auth.uid())))
  WITH CHECK (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS ad_reviews_staff_select ON public.ad_reviews;
CREATE POLICY ad_reviews_staff_select
  ON public.ad_reviews FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

-- A staff member writes reviews as themselves only.
DROP POLICY IF EXISTS ad_reviews_staff_insert ON public.ad_reviews;
CREATE POLICY ad_reviews_staff_insert
  ON public.ad_reviews FOR INSERT TO authenticated
  WITH CHECK (public.is_staff((SELECT auth.uid())) AND reviewer_id = (SELECT auth.uid()));

REVOKE ALL ON public.ad_test_videos FROM PUBLIC;
REVOKE ALL ON public.ad_test_videos FROM anon;
REVOKE ALL ON public.ad_test_videos FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ad_test_videos TO authenticated;
GRANT ALL ON public.ad_test_videos TO service_role;

REVOKE ALL ON public.ad_reviews FROM PUBLIC;
REVOKE ALL ON public.ad_reviews FROM anon;
REVOKE ALL ON public.ad_reviews FROM authenticated;
GRANT SELECT, INSERT ON public.ad_reviews TO authenticated;
GRANT ALL ON public.ad_reviews TO service_role;

COMMENT ON TABLE public.ad_test_videos IS
  'ENG-1891: one row per test ad video (ENG-1832), with its brand workspace, source competitor ad, AI check and cost. Staff only.';
COMMENT ON TABLE public.ad_reviews IS
  'ENG-1891: staff keep / fix / drop reviews of test ad videos. Append only; the latest review per video is the verdict. Shared with ENG-1843.';

-- An earlier draft of this table (dated 20261105) may already exist. CREATE TABLE IF NOT EXISTS
-- does not change its keys, so replace them here. Safe to re-run.
ALTER TABLE public.ad_test_videos ALTER COLUMN video_generation_id DROP NOT NULL;
ALTER TABLE public.ad_test_videos DROP CONSTRAINT IF EXISTS ad_test_videos_video_generation_id_fkey;
ALTER TABLE public.ad_test_videos
  ADD CONSTRAINT ad_test_videos_video_generation_id_fkey
  FOREIGN KEY (video_generation_id) REFERENCES public.ai_video_generations(id) ON DELETE SET NULL;

ALTER TABLE public.ad_test_videos DROP CONSTRAINT IF EXISTS ad_test_videos_client_workspace_id_fkey;
ALTER TABLE public.ad_test_videos
  ADD CONSTRAINT ad_test_videos_client_workspace_id_fkey
  FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE CASCADE;

ALTER TABLE public.ad_reviews ALTER COLUMN reviewer_id DROP NOT NULL;
ALTER TABLE public.ad_reviews DROP CONSTRAINT IF EXISTS ad_reviews_reviewer_id_fkey;
ALTER TABLE public.ad_reviews
  ADD CONSTRAINT ad_reviews_reviewer_id_fkey
  FOREIGN KEY (reviewer_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.ad_reviews DROP CONSTRAINT IF EXISTS ad_reviews_video_workspace_fkey;
ALTER TABLE public.ad_reviews
  ADD CONSTRAINT ad_reviews_video_workspace_fkey
  FOREIGN KEY (ad_test_video_id, client_workspace_id)
  REFERENCES public.ad_test_videos (id, client_workspace_id) ON DELETE CASCADE;

COMMIT;
