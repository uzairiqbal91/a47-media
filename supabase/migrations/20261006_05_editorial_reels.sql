-- ENG-1031 / ENG-1032 — one row per morning video, made during morning prep.
--
-- Andre, 5 Oct 2026 (ENG-1030): a video posts only after a person watches the FINISHED video, so it
-- is made before the card goes out, not after confirmation. Each video is made in its own server
-- slot (one video fits a 5-minute slot — Phase 0, ENG-1027), and this row is its record: what clip,
-- which window and why, the headline and caption, the finished file, and every cost it caused (the
-- $2-per-client-per-day cap is enforced from `workspace_cost_ledger` rows named here, not from what
-- the code saw at call time — ENG-1041).
--
-- Service-role only, like the plan tables: the card reads it through the server.

BEGIN;

CREATE TABLE IF NOT EXISTS public.editorial_reels (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_item_id        uuid NOT NULL UNIQUE REFERENCES public.daily_plan_items(id) ON DELETE CASCADE,
  plan_id             uuid NOT NULL REFERENCES public.daily_plans(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  -- The plan's own date, so "per client per day" is the client's day.
  plan_date           date NOT NULL,
  status              text NOT NULL DEFAULT 'queued'
                        CHECK (status IN ('queued', 'making', 'ready', 'failed', 'skipped')),
  source_post_url     text NOT NULL,
  platform            text NOT NULL CHECK (platform IN ('instagram', 'tiktok')),
  account             text NOT NULL,
  source_caption      text,
  source_seconds      numeric,
  source_width        integer,
  source_height       integer,
  window_start        numeric,
  window_end          numeric,
  window_reason       text,
  trim_checked        boolean,
  trim_adjustments    jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- What the watch step read: story point, language, faces / on-screen text bands, own headline.
  analysis            jsonb,
  headline            text,
  caption             text,
  -- Why there is no headline, when there is none ("no clear spot", "every headline named …").
  headline_note       text,
  template            text,
  layout              jsonb,
  content_output_id   uuid REFERENCES public.content_outputs(id) ON DELETE SET NULL,
  video_url           text,
  cover_url           text,
  cover_seconds       numeric,
  -- [{provider, external_id, cost_usd, recorded}] — the ledger rows this video caused.
  cost_refs           jsonb NOT NULL DEFAULT '[]'::jsonb,
  attempts            integer NOT NULL DEFAULT 0,
  error               text,
  claimed_at          timestamptz,
  made_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS editorial_reels_plan_idx ON public.editorial_reels (plan_id);
CREATE INDEX IF NOT EXISTS editorial_reels_workspace_day_idx ON public.editorial_reels (client_workspace_id, plan_date);
CREATE INDEX IF NOT EXISTS editorial_reels_open_idx ON public.editorial_reels (status, claimed_at) WHERE status IN ('queued', 'making');

ALTER TABLE public.editorial_reels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS editorial_reels_creator_or_staff_select ON public.editorial_reels;
CREATE POLICY editorial_reels_creator_or_staff_select
  ON public.editorial_reels FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = editorial_reels.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.editorial_reels FROM anon, authenticated;

-- The morning card's "ready" notice waits for the day's videos (they are made before the card goes
-- out). Claimed once, by whichever finisher sets this first.
ALTER TABLE public.daily_plans ADD COLUMN IF NOT EXISTS card_notified_at timestamptz;

COMMIT;
