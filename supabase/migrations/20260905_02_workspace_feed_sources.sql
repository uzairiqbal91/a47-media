-- ENG-551 (ENG-529 U2a) — the client's OWN feeds, ingested by the existing pipeline.
--
-- The daily editorial routine picks stories from real news. There was no real news to pick from:
-- `news` (32k rows) is RESEARCH OUTPUT, not an ingested feed, and the only true ingestion is
-- `feed_articles`, fed by FOUR hard-coded business feeds. Khaleej Times and Gulf News — roughly 60%
-- of the links the editorial team actually works from — were never ingested at all.
--
-- This table is the missing half: per-workspace feed subscriptions that the EXISTING feed-ingest
-- cron unions with its static baseline. There is no second fetcher, no second parser and no second
-- store; a client feed becomes an ordinary `feed_articles` row like any baseline feed's.
--
-- ── The one design decision worth reading ──
--
-- `feed_articles` stays GLOBAL and stays unique on `source_url`. There is deliberately NO workspace
-- column on it. Ten clients subscribing to Khaleej Times share one fetch and one set of rows, and
-- what makes those rows *theirs* is `source_slug`: a pure, deterministic function of the feed URL
-- (`src/lib/feed/source-slug.ts`), identical in every workspace. A workspace's candidates are
--
--   feed_articles WHERE source IN (that workspace's enabled source_slugs) AND recent
--
-- Had the slug been per-workspace, the second workspace to add a feed would insert nothing (ON
-- CONFLICT DO NOTHING) and its morning run would report an empty day beside a healthy feed list.
--
-- ── Fetch bookkeeping ──
--
-- `last_fetched_at` / `last_fetch_status` / `last_fetch_error` are stamped by the cron on EVERY row
-- sharing a feed URL, success or failure. They are the ordering key for the per-tick bound (oldest
-- first, NULL first) and the only honest answer to "is my feed working?" — ENG-305 is the standing
-- reminder that a green cron dashboard is not that answer.
--
-- NOTHING IS SEEDED HERE. The setup interview (ENG-538) writes a workspace's feeds; a migration that
-- seeded them would silently re-add a feed the client had removed on every re-run.

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_feed_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  -- The publication's name as the client would say it ("Khaleej Times"), shown in the feed list.
  name text NOT NULL,
  feed_url text NOT NULL,
  -- Where a human goes to read the publication. Never fetched; it is for the UI and for the
  -- operator who has to judge whether a feed is the one they meant.
  homepage_url text,
  -- `feed_articles.source`. Deterministic from `feed_url`, SHARED across workspaces — see above.
  source_slug text NOT NULL,
  -- Editorial weight, not credibility: tier1 = the papers of record the routine may lead with,
  -- tier2 = lifestyle/listings that colour a day, global = wires for the international slot.
  tier text NOT NULL DEFAULT 'tier1' CHECK (tier IN ('tier1', 'tier2', 'global')),
  -- The tag every article from this feed is stored with (feed_articles.jurisdiction). A POOL
  -- BOUNDARY, not a label: feed-build selects idea-card candidates with a bare
  -- `.eq('jurisdiction', 'UAE')` for every UAE workspace, regulated ones included, so a global wire
  -- tagged 'UAE' would drop BBC World and Al Jazeera stories into every workspace's pool. Global
  -- feeds carry 'GLOBAL', which matches no workspace tag; the routine reads them by source_slug.
  jurisdiction text NOT NULL DEFAULT 'UAE',
  credibility numeric NOT NULL DEFAULT 0.8,
  enabled boolean NOT NULL DEFAULT true,
  last_fetched_at timestamptz,
  last_fetch_status text,
  last_fetch_error text,
  -- SET NULL, matching every other nullable audit `created_by` in this schema: deleting the staff
  -- member who added a feed must not cascade away the workspace's subscription, and must not fail
  -- the delete either. The feed outlives the person who typed it in.
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- One subscription per feed per workspace. The API turns a duplicate into "that feed is already
  -- on your list" rather than a second row that doubles nothing but the fetch bookkeeping.
  UNIQUE (client_workspace_id, feed_url)
);

COMMENT ON TABLE public.workspace_feed_sources IS
  'ENG-551. A client workspace''s own news feeds, unioned into the existing feed-ingest cron. '
  'Articles land in the global feed_articles keyed by source_slug; this table never stores article '
  'content and feed_articles deliberately carries no workspace column.';

COMMENT ON COLUMN public.workspace_feed_sources.source_slug IS
  'ENG-551. feed_articles.source. A pure function of the feed URL (src/lib/feed/source-slug.ts), so '
  'every workspace subscribing to the same feed reads the same rows. Never per-workspace.';

COMMENT ON COLUMN public.workspace_feed_sources.last_fetch_status IS
  'ENG-551. What the last ingest tick observed for this feed: ''ok: N items'', ''empty: 0 items'', '
  'or ''failed'' with the reason in last_fetch_error. Stamped on every row sharing the feed URL.';

-- The cron''s claim order: enabled feeds, oldest fetch first, NULL (never fetched) first. Postgres
-- sorts NULLs LAST on an ASC index by default, so the index states NULLS FIRST to match the query.
CREATE INDEX IF NOT EXISTS workspace_feed_sources_enabled_last_fetched_idx
  ON public.workspace_feed_sources (enabled, last_fetched_at ASC NULLS FIRST);

-- The morning run's read: given a workspace's enabled slugs, which feed did an article come from.
CREATE INDEX IF NOT EXISTS workspace_feed_sources_source_slug_idx
  ON public.workspace_feed_sources (source_slug);

-- The feed list for one workspace.
CREATE INDEX IF NOT EXISTS workspace_feed_sources_workspace_idx
  ON public.workspace_feed_sources (client_workspace_id);

ALTER TABLE public.workspace_feed_sources ENABLE ROW LEVEL SECURITY;

-- Creator-or-staff, through the workspace — the single predicate every workspace surface gates on.
-- SELECT only: writes reach this table through the service-role API routes, which re-verify the
-- human actor on every call. No INSERT/UPDATE/DELETE policy means those are denied by default.
DROP POLICY IF EXISTS workspace_feed_sources_creator_or_staff_select ON public.workspace_feed_sources;
CREATE POLICY workspace_feed_sources_creator_or_staff_select
  ON public.workspace_feed_sources FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = workspace_feed_sources.client_workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
  );

COMMENT ON POLICY workspace_feed_sources_creator_or_staff_select ON public.workspace_feed_sources IS
  'ENG-551: a workspace''s feeds are readable by its creator or by staff. Writes are service-role only.';

-- RLS does not police TRUNCATE, and the browser never needs direct table access here — every read
-- the UI performs goes through /api/w/[workspaceId]/feeds on a service client.
REVOKE ALL ON TABLE public.workspace_feed_sources FROM anon, authenticated;

COMMIT;

-- Verify:
--   SELECT relrowsecurity FROM pg_class WHERE relname = 'workspace_feed_sources';          -> t
--   SELECT count(*) FROM public.workspace_feed_sources;                                    -> 0 (nothing seeded)
--   SELECT indexname FROM pg_indexes WHERE tablename = 'workspace_feed_sources';
--       -> workspace_feed_sources_pkey, _client_workspace_id_feed_url_key,
--          _enabled_last_fetched_idx, _source_slug_idx, _workspace_idx
--   SELECT has_table_privilege('anon', 'public.workspace_feed_sources', 'SELECT');          -> f
--   SELECT has_table_privilege('authenticated', 'public.workspace_feed_sources', 'SELECT'); -> f
--   SELECT conname FROM pg_constraint WHERE conrelid = 'public.workspace_feed_sources'::regclass
--     AND contype = 'c';                                                                    -> the tier CHECK
