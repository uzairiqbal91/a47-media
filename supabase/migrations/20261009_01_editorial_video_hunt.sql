-- ENG-1171 (A1) — the morning's videos are WATCHED before they are chosen.
--
-- Andre, 9 Oct: "the most important thing is that the video is relevant and suitable to the client
-- brand, and that it is viral and trending." Phase 1 chose up to 3 videos from their captions and
-- only watched them afterwards, to trim. Now each contender is downloaded and watched in its own
-- background slot, judged against the brand on what it SHOWS, and the final choice reads those
-- verdicts. Zero videos is a valid morning.
--
-- One hunt per plan (the brand-fit brief, frozen at morning time, and where the hunt stands); one
-- candidate row per watched video (its verdict, the kept download, every cost it caused). A
-- candidate becomes a plan item and an `editorial_reels` row only once chosen, so the card and the
-- execution path never see a contender. Later tickets add tiers (A2: X, then wider) and the
-- clean-copy search (A3) to the same rows.
--
-- Service-role only, like the plan and reel tables.

BEGIN;

CREATE TABLE IF NOT EXISTS public.editorial_video_hunts (
  plan_id             uuid PRIMARY KEY REFERENCES public.daily_plans(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  plan_date           date NOT NULL,
  -- watching: contenders are being watched · choosing: one slot holds the choice · done: chosen (or none)
  stage               text NOT NULL DEFAULT 'watching' CHECK (stage IN ('watching', 'choosing', 'done')),
  -- The brand-fit brief, recent output and slot times, as the morning saw them. Today's pieces are
  -- read live at the choice (a refresh may have changed them).
  brief               jsonb NOT NULL,
  -- Recorded BEFORE any item is written, so a choice that dies part-way is finished, never re-asked
  -- (and never writes the same video twice).
  chosen_candidate_ids uuid[],
  -- What was chosen and passed over, and why, once done. The card reads it here: the plan's own
  -- context is never written after the plan is proposed (a refresh rewrites it whole).
  outcome             jsonb,
  -- The choice is made with whatever has settled by then; a candidate still out is failed.
  deadline_at         timestamptz NOT NULL,
  -- The choosing slot's lease; a stale one is taken over by the sweep.
  claimed_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS editorial_video_hunts_open_idx ON public.editorial_video_hunts (stage, updated_at) WHERE stage <> 'done';

CREATE TABLE IF NOT EXISTS public.editorial_video_candidates (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id             uuid NOT NULL REFERENCES public.editorial_video_hunts(plan_id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  plan_date           date NOT NULL,
  -- Where it was found. A2 adds 'x' and 'wider'.
  tier                text NOT NULL DEFAULT 'watch_list' CHECK (tier IN ('watch_list', 'x', 'wider')),
  status              text NOT NULL DEFAULT 'queued'
                        CHECK (status IN ('queued', 'watching', 'fit', 'unfit', 'failed', 'skipped', 'chosen', 'not_chosen')),
  platform            text NOT NULL CHECK (platform IN ('instagram', 'tiktok', 'x')),
  post_url            text NOT NULL,
  account             text NOT NULL,
  caption             text,
  posted_at           timestamptz,
  views               bigint,
  likes               bigint,
  comments            bigint,
  followers           bigint,
  verified            boolean,
  duration_seconds    numeric,
  also_posted_by      jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- The text pick's working title, bucket and reason (the final choice may rewrite them).
  headline            text,
  bucket              text,
  pick_reason         text,
  -- The brand-fit verdict from watching it: {fits, score, reason, hard_rule, viral_score}.
  fit                 jsonb,
  -- Why it was not used, in plain words (unfit, failed, skipped, not chosen).
  reason              text,
  -- The watch's reading and the trim, reused by the reel so nothing is watched twice.
  analysis            jsonb,
  window_start        numeric,
  window_end          numeric,
  window_reason       text,
  trim_checked        boolean,
  trim_adjustments    jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- The download, kept so the reel is made without paying for it again.
  source_storage_path     text,
  source_storage_provider text,
  source_video_url        text,
  source_seconds      numeric,
  source_width        integer,
  source_height       integer,
  source_caption      text,
  -- [{provider, external_id, cost_usd, recorded}] — every ledger row this candidate caused.
  cost_refs           jsonb NOT NULL DEFAULT '[]'::jsonb,
  attempts            integer NOT NULL DEFAULT 0,
  claimed_at          timestamptz,
  watched_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, post_url)
);

CREATE INDEX IF NOT EXISTS editorial_video_candidates_plan_idx ON public.editorial_video_candidates (plan_id);
CREATE INDEX IF NOT EXISTS editorial_video_candidates_workspace_day_idx ON public.editorial_video_candidates (client_workspace_id, plan_date);
CREATE INDEX IF NOT EXISTS editorial_video_candidates_open_idx ON public.editorial_video_candidates (status, claimed_at) WHERE status IN ('queued', 'watching');

ALTER TABLE public.editorial_video_hunts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_video_candidates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.editorial_video_hunts FROM anon, authenticated;
REVOKE ALL ON TABLE public.editorial_video_candidates FROM anon, authenticated;

-- A chosen candidate's reel reuses the candidate's download and watch.
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS candidate_id uuid REFERENCES public.editorial_video_candidates(id) ON DELETE SET NULL;

COMMIT;
