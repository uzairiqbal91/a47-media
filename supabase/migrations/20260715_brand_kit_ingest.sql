-- U13/U14 · Brand-kit ingestion — runs and assets.
--
-- HAND-RUN IN PROD BEFORE THE CODE MERGES (R-S1: nothing in CI deploys the database).
-- The integration harness applies this on top of the baseline, so it is testable first —
-- see POST_BASELINE_MIGRATIONS in __tests__/integration/global-setup.ts.
--
-- ─── Why assets are keyed on the WORKSPACE, not the user ───
--
-- `brand_kit_assets.storage_path` is `brand-kit-assets/{client_workspace_id}/{brand_kit_id}/{sha1}`.
-- NOT `{user_id}`. This is the single most consequential decision in the file.
--
-- A brand kit is a WORKSPACE asset — every staff member may use it (R2, and U3 is what makes
-- that true). But `isOwnGeneratedImageUrl(url, userId)` is a `{userId}/` prefix check, and the
-- agent's generate_image inherits it. Key on the ingester's user id and the FIRST time a second
-- staff member opens the chat — the exact scenario U3 exists to enable — every brand-kit
-- reference silently fails that check, and reference-image conditioning degrades to
-- descriptor-only with no error anywhere.
--
-- The tempting fix is to widen the predicate to "any brand-kit-assets/** URL". That deletes the
-- tenant check outright: one client's brand images would condition another's. Key on the
-- workspace instead, and the predicate stays a real boundary.
--
-- ─── The bucket is PRIVATE ───
--
-- Scraped Instagram/YouTube content is already public, so mirroring it is not the risk. The
-- risk is that the SAME flow accepts operator UPLOADS — unreleased client material, campaign
-- art under embargo. This repo has been bitten by exactly that before
-- (`uploaded-face-photos-public-bucket-privacy`). Private bucket, signed URLs.
--
-- Create the bucket by hand in the Supabase dashboard (Storage → New bucket):
--     name: brand-kit-assets      public: OFF

BEGIN;

-- ─── Ingest runs ───

CREATE TABLE IF NOT EXISTS public.brand_kit_ingest_runs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_kit_id        uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  client_workspace_id uuid REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  actor_user_id       uuid REFERENCES auth.users(id) ON DELETE SET NULL,

  source_type         text NOT NULL CHECK (source_type IN ('instagram', 'youtube', 'website')),
  source_ref          text NOT NULL,          -- handle, channel url, or page url

  -- Apify's own ids. `external_run_id` is what a webhook claims to be about — we NEVER trust
  -- the dataset id a webhook sends, we look up THIS row and ask Apify for that run's dataset.
  -- Otherwise a forged webhook names an attacker's dataset, which becomes an Editorial
  -- Guideline, which is loaded into the agent's system prompt as ground truth.
  external_run_id     text,
  actor_id            text,

  status              text NOT NULL DEFAULT 'running'
                        CHECK (status IN ('running', 'ingesting', 'completed', 'failed')),
  failure_reason      text,                   -- 'private_or_unavailable' | 'actor_error' | ...
  item_count          integer NOT NULL DEFAULT 0,
  cost_usd            numeric(12,6),          -- run.usageTotalUsd, once it is known

  -- U23's `ingest_social` parks the agent run on a waitpoint until the ingest lands.
  waitpoint_token_id  text,

  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- A webhook arrives naming an Apify run id. This is how we find OUR row for it — and the
-- uniqueness is what makes the CAS claim (`running` → `ingesting`) a real claim.
CREATE UNIQUE INDEX IF NOT EXISTS brand_kit_ingest_runs_external_uidx
  ON public.brand_kit_ingest_runs (external_run_id)
  WHERE external_run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS brand_kit_ingest_runs_kit_idx
  ON public.brand_kit_ingest_runs (brand_kit_id, created_at DESC);

-- The reconciler cron scans these. Webhooks get lost; Apify retries 11× over 32h and then
-- gives up, and a run stuck in `running` forever is invisible without this.
CREATE INDEX IF NOT EXISTS brand_kit_ingest_runs_stuck_idx
  ON public.brand_kit_ingest_runs (status, created_at)
  WHERE status IN ('running', 'ingesting');

-- ─── Assets ───

CREATE TABLE IF NOT EXISTS public.brand_kit_assets (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_kit_id        uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  client_workspace_id uuid REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  ingest_run_id       uuid REFERENCES public.brand_kit_ingest_runs(id) ON DELETE SET NULL,

  -- OUR url. Never the origin's.
  --
  -- Instagram CDN urls are signed and expire (`?oe=...&oh=...`), and a 403 a month from now
  -- reads as "the brand kit is broken", not as "the URL expired". Mirror in the same turn, and
  -- store only the mirrored path. Verified live: a real signed IG URL returns
  -- `403 — URL signature expired`.
  storage_path        text NOT NULL,
  -- Where it came from, for provenance and re-fetch. Display NEVER reads this.
  source_url          text,

  kind                text NOT NULL DEFAULT 'image'
                        CHECK (kind IN ('image', 'logo', 'video_thumbnail')),
  sha1                text NOT NULL,
  width               integer,
  height              integer,
  caption             text,                   -- UNTRUSTED. Wrapped before it reaches any model.

  created_at          timestamptz NOT NULL DEFAULT now()
);

-- The same image, mirrored twice, is one asset. Content-addressed by sha1 per kit.
CREATE UNIQUE INDEX IF NOT EXISTS brand_kit_assets_kit_sha1_uidx
  ON public.brand_kit_assets (brand_kit_id, sha1);

CREATE INDEX IF NOT EXISTS brand_kit_assets_workspace_idx
  ON public.brand_kit_assets (client_workspace_id);

-- ─── RLS ───
--
-- Staff read both; every write goes through the service-role client behind a route check.
-- anon is denied outright — a brand kit is a client's unreleased material.

ALTER TABLE public.brand_kit_ingest_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brand_kit_assets      ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_kit_ingest_runs_staff_select ON public.brand_kit_ingest_runs;
CREATE POLICY brand_kit_ingest_runs_staff_select
  ON public.brand_kit_ingest_runs FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS brand_kit_assets_staff_select ON public.brand_kit_assets;
CREATE POLICY brand_kit_assets_staff_select
  ON public.brand_kit_assets FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- ─── The grant surface, not just the policies ───
--
-- On THIS project `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public` grants ALL to
-- anon AND authenticated on every table a migration creates. Enabling RLS does not undo that,
-- and neither does REVOKE ... FROM PUBLIC — the grants are held by the roles by name.
--
-- Leaving the default grant in place would hand `authenticated` INSERT/UPDATE/DELETE/TRUNCATE.
-- RLS default-denies the first three (there is no write policy), but **TRUNCATE IS NOT SUBJECT
-- TO RLS** — a grantee can empty the table straight through every policy on it. PostgREST
-- exposes no TRUNCATE verb today, so this is latent rather than live; it stops being latent the
-- moment anything else can reach the connection.
--
-- So: revoke to zero, then grant back exactly SELECT. RLS narrows that SELECT to staff. Every
-- write goes through the service-role client behind a route check.
REVOKE ALL ON public.brand_kit_ingest_runs FROM anon, authenticated;
REVOKE ALL ON public.brand_kit_assets      FROM anon, authenticated;

GRANT SELECT ON public.brand_kit_ingest_runs TO authenticated;
GRANT SELECT ON public.brand_kit_assets      TO authenticated;

COMMENT ON TABLE public.brand_kit_ingest_runs IS
  'One Apify (or website) ingest. A webhook is matched to a row by external_run_id and CAS-claimed running -> ingesting; the dataset id in the webhook payload is NEVER trusted.';
COMMENT ON COLUMN public.brand_kit_assets.storage_path IS
  'OUR mirrored copy, keyed on client_workspace_id (NOT user_id — isOwnGeneratedImageUrl is a {userId}/ prefix check and would fail for the second staff member). Instagram CDN urls expire; source_url is provenance only.';

COMMIT;

-- Verify:
--   SELECT relrowsecurity FROM pg_class WHERE relname IN ('brand_kit_ingest_runs','brand_kit_assets');  -> t, t
--   SET ROLE anon; SELECT * FROM public.brand_kit_assets;                                               -> permission denied
--   SELECT count(*) FROM brand_kit_assets WHERE source_url LIKE '%oe=%' OR source_url LIKE '%oh=%';     -> provenance only, fine
--   SELECT count(*) FROM brand_kit_assets WHERE storage_path LIKE '%oe=%' OR storage_path LIKE '%oh=%'; -> MUST be 0
