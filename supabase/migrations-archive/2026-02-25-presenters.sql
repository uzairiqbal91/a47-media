-- ============================================
-- Presenter Avatars, Voices & Backgrounds
-- Run this in the Supabase SQL Editor
-- ============================================

-- 1. Presenters table
-- publisher_id NULL = system presenter (visible to all), UUID = user-owned (visible only to owner)
CREATE TABLE IF NOT EXISTS presenters (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  publisher_id uuid REFERENCES publishers(id) ON DELETE CASCADE,
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  gender text NOT NULL CHECK (gender IN ('male', 'female')),
  default_voice text NOT NULL,
  video_prompt_base text NOT NULL,
  negative_prompt text NOT NULL DEFAULT '',
  thumbnail_url text,
  is_active boolean DEFAULT true,
  sort_order integer DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

-- 2. Backgrounds table
-- publisher_id NULL = system background (visible to all), UUID = user-owned
CREATE TABLE IF NOT EXISTS presenter_backgrounds (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  publisher_id uuid REFERENCES publishers(id) ON DELETE CASCADE,
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  description text,
  thumbnail_url text,
  prompt_fragment text NOT NULL,
  is_active boolean DEFAULT true,
  sort_order integer DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

-- 3. Composite images (presenter + background)
CREATE TABLE IF NOT EXISTS presenter_composites (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  presenter_id uuid NOT NULL REFERENCES presenters(id) ON DELETE CASCADE,
  background_id uuid NOT NULL REFERENCES presenter_backgrounds(id) ON DELETE CASCADE,
  composite_url text NOT NULL,
  is_active boolean DEFAULT true,
  UNIQUE(presenter_id, background_id)
);

-- 4. TTS voices
CREATE TABLE IF NOT EXISTS tts_voices (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  name text UNIQUE NOT NULL,
  gender text NOT NULL CHECK (gender IN ('male', 'female')),
  description text,
  sample_url text,
  is_active boolean DEFAULT true
);

-- 5. Add columns to runs table
ALTER TABLE runs ADD COLUMN IF NOT EXISTS presenter_id uuid REFERENCES presenters(id) ON DELETE SET NULL;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS background_id uuid REFERENCES presenter_backgrounds(id) ON DELETE SET NULL;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS voice_name text;

-- ============================================
-- RLS Policies
-- ============================================

ALTER TABLE presenters ENABLE ROW LEVEL SECURITY;
ALTER TABLE presenter_backgrounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE presenter_composites ENABLE ROW LEVEL SECURITY;
ALTER TABLE tts_voices ENABLE ROW LEVEL SECURITY;

-- Presenters: system (publisher_id IS NULL) visible to all, user-owned visible only to owner
CREATE POLICY "Read presenters" ON presenters FOR SELECT
USING (publisher_id IS NULL OR publisher_id = auth.uid());

CREATE POLICY "Users create own presenters" ON presenters FOR INSERT
WITH CHECK (publisher_id = auth.uid());

CREATE POLICY "Users update own presenters" ON presenters FOR UPDATE
USING (publisher_id = auth.uid());

CREATE POLICY "Users delete own presenters" ON presenters FOR DELETE
USING (publisher_id = auth.uid());

-- Backgrounds: same dual-visibility pattern
CREATE POLICY "Read backgrounds" ON presenter_backgrounds FOR SELECT
USING (publisher_id IS NULL OR publisher_id = auth.uid());

CREATE POLICY "Users create own backgrounds" ON presenter_backgrounds FOR INSERT
WITH CHECK (publisher_id = auth.uid());

CREATE POLICY "Users update own backgrounds" ON presenter_backgrounds FOR UPDATE
USING (publisher_id = auth.uid());

CREATE POLICY "Users delete own backgrounds" ON presenter_backgrounds FOR DELETE
USING (publisher_id = auth.uid());

-- Composites: visible if the linked presenter is visible to the user
CREATE POLICY "Read composites" ON presenter_composites FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM presenters p
    WHERE p.id = presenter_id
    AND (p.publisher_id IS NULL OR p.publisher_id = auth.uid())
  )
);

CREATE POLICY "Users manage own composites" ON presenter_composites FOR INSERT
WITH CHECK (
  EXISTS (
    SELECT 1 FROM presenters p
    WHERE p.id = presenter_id AND p.publisher_id = auth.uid()
  )
);

CREATE POLICY "Users delete own composites" ON presenter_composites FOR DELETE
USING (
  EXISTS (
    SELECT 1 FROM presenters p
    WHERE p.id = presenter_id AND p.publisher_id = auth.uid()
  )
);

-- TTS voices: public read (system-managed)
CREATE POLICY "Public read voices" ON tts_voices FOR SELECT USING (true);

-- ============================================
-- Seed Data
-- ============================================

-- Seed presenters (existing Ali + Aisha — system presenters, publisher_id = NULL)
INSERT INTO presenters (publisher_id, slug, name, gender, default_voice, video_prompt_base, negative_prompt, sort_order) VALUES
(NULL, 'ali', 'Ali', 'male', 'Neil',
 'A young Arab man with short black hair and neat fade, wearing a dark charcoal crew-neck t-shirt, speaking directly to camera, close-up selfie framing, straight-on angle, 9:16 vertical, camera fixed',
 'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, frame skipping, identity drift between frames, morphing face, warping background, temporal noise, abrupt motion, blurry transitions, phone visible, hand visible, selfie stick',
 1),
(NULL, 'aisha', 'Aisha', 'female', 'Chelsie',
 'A young Arab woman with dark brown eyes and black hair in a low neat bun, wearing a cream off-white crew-neck top, speaking directly to camera, close-up selfie framing, straight-on angle, 9:16 vertical, camera fixed',
 'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, frame skipping, identity drift between frames, morphing face, warping background, temporal noise, abrupt motion, blurry transitions, phone visible, hand visible, selfie stick',
 2);

-- Seed backgrounds (system backgrounds, publisher_id = NULL)
INSERT INTO presenter_backgrounds (publisher_id, slug, name, description, prompt_fragment, sort_order) VALUES
(NULL, 'studio', 'News Studio', 'Professional broadcast setting',
 'professional broadcast studio, soft key lights, dark backdrop, on-air atmosphere', 1),
(NULL, 'cafe', 'Casual Cafe', 'Warm, relaxed cafe interior',
 'modern cafe interior, warm ambient lighting, blurred background with plants and wooden tables', 2),
(NULL, 'office', 'Modern Office', 'Sleek office with city views',
 'sleek modern office, floor-to-ceiling windows, city skyline in background, natural light', 3),
(NULL, 'outdoor', 'Outdoor Urban', 'City street at golden hour',
 'outdoor urban setting, modern city street, soft golden hour light, shallow depth of field', 4);

-- Seed ALL 25 DashScope qwen3-tts-instruct-flash voices
INSERT INTO tts_voices (name, gender, description) VALUES
('Neil', 'male', 'Professional news anchor'),
('Cherry', 'female', 'Sunny, friendly, natural'),
('Ethan', 'male', 'Warm and energetic'),
('Chelsie', 'female', 'Composed, articulate'),
('Serena', 'female', 'Gentle young woman'),
('Maia', 'female', 'Intellect and gentleness'),
('Kai', 'male', 'Soothing'),
('Elias', 'female', 'Academic storytelling style'),
('Arthur', 'male', 'Earthy, time-worn storyteller'),
('Eldric Sage', 'male', 'Calm, wise elder'),
('Moon', 'male', 'Bold and handsome'),
('Momo', 'female', 'Playful and mischievous'),
('Vivian', 'female', 'Confident and slightly feisty'),
('Nofish', 'male', 'Designer with unique pronunciation'),
('Bella', 'female', 'Casual and spirited'),
('Mia', 'female', 'Gentle as spring water'),
('Mochi', 'male', 'Clever, quick-witted young adult'),
('Bellona', 'female', 'Powerful, clear voice'),
('Vincent', 'male', 'Uniquely raspy, smoky voice'),
('Bunny', 'female', 'Cute and playful'),
('Nini', 'female', 'Soft and sweet'),
('Ebona', 'female', 'Whispery, mysterious'),
('Seren', 'female', 'Gentle and soothing'),
('Pip', 'male', 'Playful, childlike wonder'),
('Stella', 'female', 'Sweet, youthful');

-- Seed composites (8 images: 2 presenters x 4 backgrounds)
-- URLs follow convention: video_gen_A47/presenters/{presenter_slug}/{background_slug}.png
INSERT INTO presenter_composites (presenter_id, background_id, composite_url)
SELECT p.id, b.id,
  'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/presenters/' || p.slug || '/' || b.slug || '.png'
FROM presenters p CROSS JOIN presenter_backgrounds b
WHERE p.publisher_id IS NULL AND b.publisher_id IS NULL;
