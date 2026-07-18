-- ============================================================================
-- Phase C / U7 — daily ideation feed: ingestion + pgvector clustering store.
-- Date: 2026-06-19
-- Plan: docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md (U7,
--       R11, R12, R13, KTD10)
--
-- Three tables + one read-only nearest-centroid RPC modelled on the in-prod
-- pgvector pattern (`search_brand_knowledge`, 2026-02-19-brand-rag-setup.sql):
-- vector(1536) columns, HNSW vector_cosine_ops indexes, similarity = 1 - (a <=> b).
--
--   feed_cluster_centroids — SHARED dedup centroids (one per emerging story).
--   feed_articles          — SHARED ingested source items (embed + cluster state).
--   feed_idea_cards        — PER-WORKSPACE surfaced ideas (workspace-scoped RLS).
--
-- Centroids are defined BEFORE articles so feed_articles.cluster_id FK resolves
-- under alphabetical fresh-replay (parents before children — the
-- supabase-migration-alphabetical-ordering-fk-replay learning).
--
-- pgvector is already enabled in prod (CREATE EXTENSION lives in
-- 2026-02-19-brand-rag-setup.sql) — do NOT re-create it here.
--
-- All objects net-new + idempotent (IF NOT EXISTS / DROP POLICY IF EXISTS).
-- The cluster RPC is read-only and used only by the feed-cluster cron, so it is
-- service_role-only: REVOKE EXECUTE FROM PUBLIC, anon, authenticated; GRANT to
-- service_role (the sec-new-01 default-privileges discipline — Supabase
-- auto-grants new functions to anon/authenticated).
-- ============================================================================

-- ── 1. feed_cluster_centroids (SHARED) ─────────────────────────────────────
-- One centroid per emerging story. The centroid vector is the running mean of
-- its members' embeddings (lifecycle in the feed-cluster cron). Time-windowed
-- (window_start) so prior days' centroids never capture today's articles (R11).
CREATE TABLE IF NOT EXISTS feed_cluster_centroids (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jurisdiction  text,
  centroid      vector(1536),
  member_count  integer NOT NULL DEFAULT 1,
  window_start  timestamptz,
  last_updated  timestamptz NOT NULL DEFAULT now(),
  label         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Vector similarity search index (HNSW + cosine — mirrors document_chunks).
CREATE INDEX IF NOT EXISTS idx_feed_cluster_centroids_centroid
  ON feed_cluster_centroids USING hnsw (centroid vector_cosine_ops);

-- The cron filters candidates by jurisdiction + window before the <=> ANN scan.
CREATE INDEX IF NOT EXISTS idx_feed_cluster_centroids_jurisdiction_window
  ON feed_cluster_centroids (jurisdiction, window_start);

COMMENT ON TABLE feed_cluster_centroids IS
  'SHARED dedup centroids for the daily ideation feed (one per emerging story). '
  'centroid is the running mean of member embeddings; window_start time-windows '
  'clusters so prior days never absorb today''s articles (R11). Staff-read only — '
  'no workspace scope (the per-workspace surface is feed_idea_cards).';

-- ── 2. feed_articles (SHARED) ──────────────────────────────────────────────
-- Ingested source items. Two status columns drive the staged crons:
-- embed_status (feed-embed) then cluster_status (feed-cluster), mirroring the
-- classify-articles status-column-claim pattern.
CREATE TABLE IF NOT EXISTS feed_articles (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source         text,
  source_url     text UNIQUE,
  title          text,
  summary        text,
  jurisdiction   text,
  published_at   timestamptz,
  embedding      vector(1536),
  cluster_id     uuid REFERENCES feed_cluster_centroids(id) ON DELETE SET NULL,
  embed_status   text NOT NULL DEFAULT 'pending'
                   CHECK (embed_status IN ('pending', 'embedded', 'failed')),
  cluster_status text NOT NULL DEFAULT 'pending'
                   CHECK (cluster_status IN ('pending', 'clustered')),
  credibility    numeric NOT NULL DEFAULT 0.5,
  velocity       numeric NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Vector similarity index on the article embedding (HNSW + cosine).
CREATE INDEX IF NOT EXISTS idx_feed_articles_embedding
  ON feed_articles USING hnsw (embedding vector_cosine_ops);

-- Cron claim indexes: feed-embed claims by embed_status; feed-cluster claims by
-- (cluster_status, jurisdiction) over already-embedded rows.
CREATE INDEX IF NOT EXISTS idx_feed_articles_embed_status
  ON feed_articles (embed_status);

CREATE INDEX IF NOT EXISTS idx_feed_articles_cluster_status_jurisdiction
  ON feed_articles (cluster_status, jurisdiction);

COMMENT ON TABLE feed_articles IS
  'SHARED ingested feed source items. embed_status + cluster_status drive the '
  'staged feed-embed/feed-cluster crons (status-column claim, mirrors '
  'classify-articles). source_url is UNIQUE so ingest is idempotent via '
  'ON CONFLICT DO NOTHING. Staff-read only (shared, not workspace-scoped).';

-- ── 3. feed_idea_cards (PER-WORKSPACE) ─────────────────────────────────────
-- The per-workspace surfaced idea (built in U8 from a centroid). Workspace-
-- scoped RLS mirrors compliance_pieces (staff OR workspace approver).
CREATE TABLE IF NOT EXISTS feed_idea_cards (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE CASCADE,
  cluster_id          uuid NOT NULL REFERENCES feed_cluster_centroids(id) ON DELETE CASCADE,
  lane                text CHECK (lane IN ('trending', 'local_angle', 'calendar', 'evergreen')),
  score               numeric,
  relevance_reasoning text,
  trend_signal        text,
  credibility         numeric,
  compliance_flag     text CHECK (compliance_flag IN ('clear', 'amber', 'hard_gated')),
  localized_angle     text,
  for_date            date,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- One card per (workspace, cluster, day) — re-running the build for a day upserts.
CREATE UNIQUE INDEX IF NOT EXISTS uq_feed_idea_cards_workspace_cluster_date
  ON feed_idea_cards (client_workspace_id, cluster_id, for_date);

-- The feed route lists a workspace's cards for a day, newest/highest first.
CREATE INDEX IF NOT EXISTS idx_feed_idea_cards_workspace_date
  ON feed_idea_cards (client_workspace_id, for_date);

COMMENT ON TABLE feed_idea_cards IS
  'PER-WORKSPACE surfaced feed ideas (built in U8 from shared centroids). '
  'Workspace-scoped: RLS read = staff OR workspace approver, mirroring '
  'compliance_pieces. UNIQUE (workspace, cluster, day) so a daily rebuild '
  'upserts rather than duplicates. compliance_flag is the U3 pre-screen verdict.';

-- ── 4. feed_nearest_centroid RPC (read-only, service_role only) ─────────────
-- Server-side nearest-centroid for the feed-cluster cron, modelled on
-- search_brand_knowledge: similarity = 1 - (centroid <=> query), ORDER BY the
-- raw <=> distance so the HNSW index is used, LIMIT 1. Candidates are constrained
-- to the same jurisdiction and the active time window (window_start >=
-- p_window_start) so prior days do not capture today's articles (R11).
CREATE OR REPLACE FUNCTION feed_nearest_centroid(
  query_embedding vector(1536),
  p_jurisdiction  text,
  match_threshold float,
  p_window_start  timestamptz
)
RETURNS TABLE (
  centroid_id uuid,
  similarity  float
)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    fc.id AS centroid_id,
    1 - (fc.centroid <=> query_embedding) AS similarity
  FROM feed_cluster_centroids fc
  WHERE fc.jurisdiction IS NOT DISTINCT FROM p_jurisdiction
    AND fc.window_start >= p_window_start
    AND fc.centroid IS NOT NULL
    AND 1 - (fc.centroid <=> query_embedding) > match_threshold
  ORDER BY fc.centroid <=> query_embedding
  LIMIT 1;
END;
$$;

-- Read-only RPC used only by the feed-cluster cron (service_role). Supabase's
-- ALTER DEFAULT PRIVILEGES auto-grants new functions to anon/authenticated, so a
-- bare REVOKE FROM PUBLIC is insufficient — revoke all three, then grant only to
-- service_role (sec-new-01 / AE15).
REVOKE EXECUTE ON FUNCTION feed_nearest_centroid(vector, text, float, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION feed_nearest_centroid(vector, text, float, timestamptz)
  TO service_role;

COMMENT ON FUNCTION feed_nearest_centroid(vector, text, float, timestamptz) IS
  'Read-only nearest-centroid for the feed-cluster cron (KTD10). Mirrors '
  'search_brand_knowledge: cosine similarity = 1 - (centroid <=> query), '
  'jurisdiction + time-window constrained (R11), HNSW-backed ORDER BY <=> LIMIT 1. '
  'service_role only.';

-- ── 5. RLS ─────────────────────────────────────────────────────────────────
-- Shared tables (feed_articles, feed_cluster_centroids): staff-read only. No
-- workspace scope on these — they are the shared ingestion/dedup substrate.
-- feed_idea_cards: staff OR workspace approver (mirrors compliance_pieces).
-- No authenticated write policy on any table — all writes go through the
-- service-role crons (feed-ingest / feed-embed / feed-cluster) and U8 builder.
ALTER TABLE feed_cluster_centroids ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_articles          ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_idea_cards        ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff read feed centroids" ON feed_cluster_centroids;
CREATE POLICY "staff read feed centroids" ON feed_cluster_centroids
  FOR SELECT TO authenticated
  USING (is_staff(auth.uid()));

DROP POLICY IF EXISTS "staff read feed articles" ON feed_articles;
CREATE POLICY "staff read feed articles" ON feed_articles
  FOR SELECT TO authenticated
  USING (is_staff(auth.uid()));

DROP POLICY IF EXISTS "read idea cards in workspace" ON feed_idea_cards;
CREATE POLICY "read idea cards in workspace" ON feed_idea_cards
  FOR SELECT TO authenticated
  USING (
    is_staff(auth.uid())
    OR is_workspace_approver(auth.uid(), client_workspace_id)
  );
