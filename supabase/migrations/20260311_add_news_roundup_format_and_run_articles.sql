-- ============================================
-- 1. Add "News Roundup Podcast" format spec
-- ============================================

INSERT INTO format_specs (spec_name, format, spec_details, is_active)
VALUES (
  'News Roundup Podcast',
  'audio',
  '{"duration": "3-5 min", "speakers": 2, "style": "news roundup", "multi_article": true}'::jsonb,
  true
)
ON CONFLICT DO NOTHING;

-- ============================================
-- 2. Create run_articles join table
-- Supports multi-article content (e.g., News Roundup)
-- ============================================

CREATE TABLE IF NOT EXISTS run_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  news_id UUID NOT NULL,  -- no FK: news rows may be managed by n8n/external systems
  display_order INT NOT NULL DEFAULT 0,
  relevance_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_run_articles_run_id ON run_articles(run_id);

-- RLS: access inherited through run ownership
ALTER TABLE run_articles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own run articles"
  ON run_articles FOR SELECT
  USING (run_id IN (SELECT id FROM runs WHERE publisher_id = auth.uid()));

CREATE POLICY "Users can insert their own run articles"
  ON run_articles FOR INSERT
  WITH CHECK (run_id IN (SELECT id FROM runs WHERE publisher_id = auth.uid()));

CREATE POLICY "Users can update their own run articles"
  ON run_articles FOR UPDATE
  USING (run_id IN (SELECT id FROM runs WHERE publisher_id = auth.uid()));

CREATE POLICY "Users can delete their own run articles"
  ON run_articles FOR DELETE
  USING (run_id IN (SELECT id FROM runs WHERE publisher_id = auth.uid()));

-- ============================================
-- 3. Add migrated_from_episode_id column to runs
-- For traceability during podcast migration rollback window
-- ============================================

ALTER TABLE runs ADD COLUMN IF NOT EXISTS migrated_from_episode_id UUID;

-- Partial index for idempotency checks and rollback queries
CREATE INDEX IF NOT EXISTS idx_runs_migrated_from_episode_id
  ON runs(migrated_from_episode_id) WHERE migrated_from_episode_id IS NOT NULL;

-- Unique constraint to prevent duplicate article links
CREATE UNIQUE INDEX IF NOT EXISTS idx_run_articles_run_id_news_id
  ON run_articles(run_id, news_id);
