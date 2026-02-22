-- ============================================
-- Dynamic Video Types
-- ============================================

-- 1. Create video_types table
CREATE TABLE video_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  icon TEXT DEFAULT 'video',
  worker_mode TEXT NOT NULL,
  storyboard_rules TEXT NOT NULL,
  expander_rules TEXT NOT NULL,
  scene_config JSONB DEFAULT '{}',
  is_active BOOLEAN DEFAULT true,
  sort_order INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- 2. Add video_type_id to runs table (nullable for backward compat)
ALTER TABLE runs ADD COLUMN video_type_id UUID REFERENCES video_types(id);

-- 3. Seed the 3 initial video types
-- Note: storyboard_rules and expander_rules are placeholder text here.
-- The actual content will be populated via Supabase dashboard with the
-- full markdown from the plan (Phase 3C/3D/3E).

INSERT INTO video_types (slug, name, description, icon, worker_mode, storyboard_rules, expander_rules, scene_config, sort_order)
VALUES
  (
    'presenter',
    'AI Presenter + B-Roll',
    'AI-generated presenter talks to camera with b-roll cutaway imagery. Best for explainers and news breakdowns.',
    'presenter',
    'presenter',
    'PRESENTER_RULES_PLACEHOLDER',
    'PRESENTER_EXPANDER_PLACEHOLDER',
    '{"onCamDurationSec": 3, "brollPerScene": 2}',
    0
  ),
  (
    'voiceover',
    'Voiceover + B-Roll',
    'Professional narration over cinematic b-roll imagery. No presenter on camera. Best for documentary-style content.',
    'film',
    'voiceover',
    'VOICEOVER_RULES_PLACEHOLDER',
    'VOICEOVER_EXPANDER_PLACEHOLDER',
    '{"brollPerScene": 4}',
    1
  ),
  (
    'kinetic',
    'Kinetic Text Cards',
    'Bold text cards with atmospheric backgrounds. No voiceover. Best for quick stats, key takeaways, and social clips.',
    'type',
    'kinetic',
    'KINETIC_RULES_PLACEHOLDER',
    'KINETIC_EXPANDER_PLACEHOLDER',
    '{"cardsPerScene": 1, "cardDurationSec": 5}',
    2
  );

-- 4. Enable RLS (allow public read for active types)
ALTER TABLE video_types ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read active video types"
  ON video_types FOR SELECT
  USING (is_active = true);
