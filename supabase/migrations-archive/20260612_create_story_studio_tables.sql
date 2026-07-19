-- Story Studio M1: projects → episodes → scenes → shots + reference bank
-- Plan: docs/plans/2026-06-12-feat-story-studio-m1-core-wizard-plan.md
--
-- Conventions:
-- - publisher_id denormalized on every table for flat RLS; composite FKs
--   (parent_id, publisher_id) make denormalization drift impossible.
-- - TEXT + CHECK for enums (not Postgres enums).
-- - Server-owned state/storage columns are protected from client UPDATE by
--   the story_studio_block_client_writes trigger (service_role passes).
-- - Status vocabulary mapping to ai_video_generations lives in
--   src/types/story-studio.ts (shots.video_status is a reconciled cache;
--   ai_video_generations.status is authoritative post-submission).

-- ============================================================
-- Tables
-- ============================================================

CREATE TABLE story_projects (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  genre         TEXT NOT NULL CHECK (genre IN ('brand_story', 'ugc_ad', 'fictional_drama')),
  idea_text     TEXT NOT NULL CHECK (char_length(idea_text) BETWEEN 10 AND 50000),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, publisher_id)
);

CREATE TABLE story_episodes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL,
  publisher_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  episode_number  INT  NOT NULL DEFAULT 1 CHECK (episode_number > 0),
  current_step    TEXT NOT NULL DEFAULT 'idea'
                    CHECK (current_step IN ('idea', 'beats', 'script', 'references', 'storyboard', 'shots', 'done')),
  -- beats[] with vin_role, intensity, duration; document-shaped, edited atomically
  beat_sheet      JSONB CHECK (beat_sheet IS NULL OR pg_column_size(beat_sheet) < 262144),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, episode_number),
  UNIQUE (id, publisher_id),
  FOREIGN KEY (project_id, publisher_id)
    REFERENCES story_projects (id, publisher_id) ON DELETE CASCADE
);

CREATE TABLE story_scenes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id    UUID NOT NULL,
  publisher_id  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scene_number  INT  NOT NULL CHECK (scene_number > 0),
  description   TEXT CHECK (description IS NULL OR char_length(description) <= 2000),
  -- single representation of the script (per scene); rows created at Step 3
  -- approval, beat → scene mapping is 1:1 (scene_number = beat index)
  script_text   TEXT CHECK (script_text IS NULL OR char_length(script_text) <= 10000),
  stale         BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (episode_id, scene_number),
  UNIQUE (id, episode_id),
  FOREIGN KEY (episode_id, publisher_id)
    REFERENCES story_episodes (id, publisher_id) ON DELETE CASCADE
);

CREATE TABLE story_reference_assets (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    UUID NOT NULL,
  publisher_id  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('character', 'environment', 'style')),
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description   TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 2000),
  image_url     TEXT,
  storage_path  TEXT,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'generating', 'ready', 'failed')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, publisher_id),
  UNIQUE (id, project_id),
  FOREIGN KEY (project_id, publisher_id)
    REFERENCES story_projects (id, publisher_id) ON DELETE CASCADE
);

CREATE TABLE story_shots (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scene_id               UUID NOT NULL,
  episode_id             UUID NOT NULL,
  publisher_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  shot_number            INT  NOT NULL CHECK (shot_number > 0),
  vin_role               TEXT CHECK (vin_role IS NULL OR vin_role IN ('open_loop', 'credibility', 'escalation', 'payoff')),
  -- 4 = floor of both models; 12 = deliberate cost ceiling (models allow 15)
  duration_sec           INT  NOT NULL DEFAULT 5 CHECK (duration_sec BETWEEN 4 AND 12),
  -- length caps match live CHECKs on ai_image_generations.prompt (1000) and
  -- ai_video_generations.prompt (5000) — verified 2026-06-12
  image_prompt           TEXT CHECK (image_prompt IS NULL OR char_length(image_prompt) <= 1000),
  video_prompt           TEXT CHECK (video_prompt IS NULL OR char_length(video_prompt) <= 5000),
  keyframe_url           TEXT,
  keyframe_storage_path  TEXT,
  keyframe_status        TEXT NOT NULL DEFAULT 'none'
                           CHECK (keyframe_status IN ('none', 'generating', 'ready', 'approved', 'failed')),
  video_generation_id    UUID REFERENCES ai_video_generations(id) ON DELETE SET NULL,
  -- cache; reconciled from ai_video_generations by the status endpoint
  video_status           TEXT NOT NULL DEFAULT 'none'
                           CHECK (video_status IN ('none', 'queued', 'rendering', 'completed', 'failed')),
  -- denormalized on completion so clips survive generation-row deletion
  video_url              TEXT,
  video_storage_path     TEXT,
  stale                  BOOLEAN NOT NULL DEFAULT false,
  error_message          TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- deferrable so user-driven renumbering swaps don't violate mid-transaction
  UNIQUE (scene_id, shot_number) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (scene_id, episode_id)
    REFERENCES story_scenes (id, episode_id) ON DELETE CASCADE,
  FOREIGN KEY (episode_id, publisher_id)
    REFERENCES story_episodes (id, publisher_id) ON DELETE CASCADE
);

CREATE TABLE story_shot_references (
  shot_id             UUID NOT NULL REFERENCES story_shots(id) ON DELETE CASCADE,
  -- NO ACTION (not RESTRICT): blocks deleting a still-referenced asset
  -- directly, but is checked at statement end so a whole-project cascade
  -- (which removes shots → shot_references in the same statement) succeeds.
  reference_asset_id  UUID NOT NULL REFERENCES story_reference_assets(id) ON DELETE NO ACTION,
  -- r2v media budget: keyframe (first_frame) + up to 4 refs = 5 items max
  position            INT NOT NULL CHECK (position BETWEEN 1 AND 4),
  PRIMARY KEY (shot_id, reference_asset_id),
  UNIQUE (shot_id, position) DEFERRABLE INITIALLY DEFERRED
);

-- ============================================================
-- Indexes (Postgres does not auto-index FK columns; poll path is hot)
-- ============================================================

CREATE INDEX idx_story_projects_publisher ON story_projects (publisher_id, updated_at DESC);
CREATE INDEX idx_story_episodes_project ON story_episodes (project_id);
CREATE INDEX idx_story_scenes_episode ON story_scenes (episode_id);
CREATE INDEX idx_story_shots_episode_status ON story_shots (episode_id, video_status);
CREATE INDEX idx_story_shots_scene ON story_shots (scene_id);
CREATE INDEX idx_story_shots_video_gen ON story_shots (video_generation_id);
CREATE INDEX idx_story_ref_assets_project ON story_reference_assets (project_id);
CREATE INDEX idx_story_shot_refs_asset ON story_shot_references (reference_asset_id);

-- ============================================================
-- updated_at triggers (shared function; never CREATE OR REPLACE it)
-- ============================================================

DROP TRIGGER IF EXISTS story_projects_updated_at ON story_projects;
CREATE TRIGGER story_projects_updated_at BEFORE UPDATE ON story_projects
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS story_episodes_updated_at ON story_episodes;
CREATE TRIGGER story_episodes_updated_at BEFORE UPDATE ON story_episodes
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS story_scenes_updated_at ON story_scenes;
CREATE TRIGGER story_scenes_updated_at BEFORE UPDATE ON story_scenes
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS story_reference_assets_updated_at ON story_reference_assets;
CREATE TRIGGER story_reference_assets_updated_at BEFORE UPDATE ON story_reference_assets
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS story_shots_updated_at ON story_shots;
CREATE TRIGGER story_shots_updated_at BEFORE UPDATE ON story_shots
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- Column write protection: clients edit prompts/descriptions/ordering;
-- servers (service_role) own state transitions and storage pointers.
-- auth.role() is 'service_role' for service-key requests, 'authenticated'
-- for client requests; direct SQL (migrations, dashboard) is unaffected.
-- ============================================================

CREATE FUNCTION story_studio_block_client_writes()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_TABLE_NAME = 'story_shots' THEN
      IF NEW.keyframe_url           IS DISTINCT FROM OLD.keyframe_url
        OR NEW.keyframe_storage_path IS DISTINCT FROM OLD.keyframe_storage_path
        OR NEW.keyframe_status       IS DISTINCT FROM OLD.keyframe_status
        OR NEW.video_generation_id   IS DISTINCT FROM OLD.video_generation_id
        OR NEW.video_status          IS DISTINCT FROM OLD.video_status
        OR NEW.video_url             IS DISTINCT FROM OLD.video_url
        OR NEW.video_storage_path    IS DISTINCT FROM OLD.video_storage_path
        OR NEW.stale                 IS DISTINCT FROM OLD.stale
        OR NEW.error_message         IS DISTINCT FROM OLD.error_message
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_TABLE_NAME = 'story_reference_assets' THEN
      IF NEW.image_url      IS DISTINCT FROM OLD.image_url
        OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
        OR NEW.status       IS DISTINCT FROM OLD.status
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_TABLE_NAME = 'story_scenes' THEN
      IF NEW.stale IS DISTINCT FROM OLD.stale THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS story_shots_protect ON story_shots;
CREATE TRIGGER story_shots_protect BEFORE UPDATE ON story_shots
  FOR EACH ROW EXECUTE FUNCTION story_studio_block_client_writes();

DROP TRIGGER IF EXISTS story_reference_assets_protect ON story_reference_assets;
CREATE TRIGGER story_reference_assets_protect BEFORE UPDATE ON story_reference_assets
  FOR EACH ROW EXECUTE FUNCTION story_studio_block_client_writes();

DROP TRIGGER IF EXISTS story_scenes_protect ON story_scenes;
CREATE TRIGGER story_scenes_protect BEFORE UPDATE ON story_scenes
  FOR EACH ROW EXECUTE FUNCTION story_studio_block_client_writes();

-- ============================================================
-- RLS — flat publisher_id ownership; INSERT additionally verifies the
-- parent row is owned (child-table RLS does not otherwise stop inserting
-- a row pointing at someone else's parent).
-- ============================================================

ALTER TABLE story_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE story_episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE story_scenes ENABLE ROW LEVEL SECURITY;
ALTER TABLE story_reference_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE story_shots ENABLE ROW LEVEL SECURITY;
ALTER TABLE story_shot_references ENABLE ROW LEVEL SECURITY;

-- story_projects
CREATE POLICY "story_projects_select" ON story_projects FOR SELECT
  USING (auth.uid() = publisher_id);
CREATE POLICY "story_projects_insert" ON story_projects FOR INSERT
  WITH CHECK (auth.uid() = publisher_id);
CREATE POLICY "story_projects_update" ON story_projects FOR UPDATE
  USING (auth.uid() = publisher_id) WITH CHECK (auth.uid() = publisher_id);
CREATE POLICY "story_projects_delete" ON story_projects FOR DELETE
  USING (auth.uid() = publisher_id);

-- story_episodes
CREATE POLICY "story_episodes_select" ON story_episodes FOR SELECT
  USING (auth.uid() = publisher_id);
CREATE POLICY "story_episodes_insert" ON story_episodes FOR INSERT
  WITH CHECK (
    auth.uid() = publisher_id
    AND EXISTS (SELECT 1 FROM story_projects p
                WHERE p.id = project_id AND p.publisher_id = auth.uid())
  );
CREATE POLICY "story_episodes_update" ON story_episodes FOR UPDATE
  USING (auth.uid() = publisher_id) WITH CHECK (auth.uid() = publisher_id);
CREATE POLICY "story_episodes_delete" ON story_episodes FOR DELETE
  USING (auth.uid() = publisher_id);

-- story_scenes
CREATE POLICY "story_scenes_select" ON story_scenes FOR SELECT
  USING (auth.uid() = publisher_id);
CREATE POLICY "story_scenes_insert" ON story_scenes FOR INSERT
  WITH CHECK (
    auth.uid() = publisher_id
    AND EXISTS (SELECT 1 FROM story_episodes e
                WHERE e.id = episode_id AND e.publisher_id = auth.uid())
  );
CREATE POLICY "story_scenes_update" ON story_scenes FOR UPDATE
  USING (auth.uid() = publisher_id) WITH CHECK (auth.uid() = publisher_id);
CREATE POLICY "story_scenes_delete" ON story_scenes FOR DELETE
  USING (auth.uid() = publisher_id);

-- story_reference_assets
CREATE POLICY "story_reference_assets_select" ON story_reference_assets FOR SELECT
  USING (auth.uid() = publisher_id);
CREATE POLICY "story_reference_assets_insert" ON story_reference_assets FOR INSERT
  WITH CHECK (
    auth.uid() = publisher_id
    AND EXISTS (SELECT 1 FROM story_projects p
                WHERE p.id = project_id AND p.publisher_id = auth.uid())
  );
CREATE POLICY "story_reference_assets_update" ON story_reference_assets FOR UPDATE
  USING (auth.uid() = publisher_id) WITH CHECK (auth.uid() = publisher_id);
CREATE POLICY "story_reference_assets_delete" ON story_reference_assets FOR DELETE
  USING (auth.uid() = publisher_id);

-- story_shots
CREATE POLICY "story_shots_select" ON story_shots FOR SELECT
  USING (auth.uid() = publisher_id);
CREATE POLICY "story_shots_insert" ON story_shots FOR INSERT
  WITH CHECK (
    auth.uid() = publisher_id
    AND EXISTS (SELECT 1 FROM story_scenes sc
                WHERE sc.id = scene_id AND sc.episode_id = episode_id
                  AND sc.publisher_id = auth.uid())
  );
CREATE POLICY "story_shots_update" ON story_shots FOR UPDATE
  USING (auth.uid() = publisher_id) WITH CHECK (auth.uid() = publisher_id);
CREATE POLICY "story_shots_delete" ON story_shots FOR DELETE
  USING (auth.uid() = publisher_id);

-- story_shot_references (ownership via shot; asset must be owned AND belong
-- to the same project as the shot's episode)
CREATE POLICY "story_shot_references_select" ON story_shot_references FOR SELECT
  USING (EXISTS (SELECT 1 FROM story_shots s
                 WHERE s.id = shot_id AND s.publisher_id = auth.uid()));
CREATE POLICY "story_shot_references_insert" ON story_shot_references FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM story_shots s
      JOIN story_episodes e ON e.id = s.episode_id
      JOIN story_reference_assets a ON a.id = reference_asset_id
      WHERE s.id = shot_id
        AND s.publisher_id = auth.uid()
        AND a.publisher_id = auth.uid()
        AND a.project_id = e.project_id
    )
  );
CREATE POLICY "story_shot_references_delete" ON story_shot_references FOR DELETE
  USING (EXISTS (SELECT 1 FROM story_shots s
                 WHERE s.id = shot_id AND s.publisher_id = auth.uid()));
