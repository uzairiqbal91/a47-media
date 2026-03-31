-- ============================================================================
-- A47 System Templates: Separate tables for default templates
-- ============================================================================
-- Creates system_templates + system_template_layers (mirrors figma_templates
-- schema but without publisher_id — shared for all users).
-- Does NOT modify figma_templates or figma_template_layers at all.
-- Safe to run multiple times (IF NOT EXISTS + ON CONFLICT).
-- ============================================================================

-- --------------------------------------------------------------------------
-- 1. Create system_templates table
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  template_slug text NOT NULL UNIQUE,
  width int NOT NULL,
  height int NOT NULL,
  background_type text NOT NULL DEFAULT 'none',
  background_color text,
  background_stops jsonb,
  preview_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------------------
-- 2. Create system_template_layers table
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_template_layers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES system_templates(id) ON DELETE CASCADE,
  layer_key text NOT NULL,
  layer_order int NOT NULL DEFAULT 0,
  name text NOT NULL,
  layer_type text NOT NULL,
  x int NOT NULL DEFAULT 0,
  y int NOT NULL DEFAULT 0,
  width int NOT NULL DEFAULT 0,
  height int NOT NULL DEFAULT 0,
  opacity float NOT NULL DEFAULT 1.0,
  rotation float NOT NULL DEFAULT 0,
  visible boolean NOT NULL DEFAULT true,
  requires_input boolean NOT NULL DEFAULT false,
  input_name text,
  asset_url text,
  clip_mask_url text,
  fill_color text,
  border_radius int DEFAULT 0,
  gradient_stops jsonb,
  font_family text,
  font_weight int,
  font_size int,
  text_color text,
  text_align text,
  line_height float,
  letter_spacing float,
  text_content text,
  min_words int,
  max_words int,
  max_characters int,
  UNIQUE (template_id, layer_key)
);

CREATE INDEX IF NOT EXISTS idx_system_template_layers_template
  ON system_template_layers(template_id);

-- --------------------------------------------------------------------------
-- 3. RLS — all authenticated users can read, no one can write (managed via service role)
-- --------------------------------------------------------------------------
ALTER TABLE system_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_template_layers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "All authenticated users can read system templates" ON system_templates;
CREATE POLICY "All authenticated users can read system templates"
  ON system_templates FOR SELECT
  USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "All authenticated users can read system template layers" ON system_template_layers;
CREATE POLICY "All authenticated users can read system template layers"
  ON system_template_layers FOR SELECT
  USING (auth.role() = 'authenticated');

-- --------------------------------------------------------------------------
-- 4. Insert all 25 A47 default templates and their layers
-- --------------------------------------------------------------------------
DO $$
DECLARE
  _logo text := 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/A47/newsroom/white_transparent%20(1).png';
  _t uuid;
BEGIN

  -- ======== 1. breaking_news_text ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('breaking_news_text', 'Breaking News - Text Only', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'logo',         10, 'logo',         'image', 60,  69,  140,  99,  1.0, 0, true, false, NULL,          _logo, NULL,      0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'banner_frame',  1, 'banner_frame', 'shape', 46,  463, 385,  73,  1.0, 0, true, false, NULL,          NULL,  '#FF3C51', 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'banner_text',   2, 'banner_text',  'text',  60,  475, 1020, 60,  1.0, 0, true, true,  'banner_text', NULL,  NULL,      0, 'Saira SemiCondensed', 700,  36,   '#FFFFFF', 'left', 1.0),
    (_t, 'text_box',      1, 'text_box',     'text',  60,  565, 796,  305, 1.0, 0, true, true,  'headline',    NULL,  NULL,      0, 'Saira SemiCondensed', 700,  75,   '#F5F6FC', 'left', 1.0);

  -- ======== 2. breaking_news_sad ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('breaking_news_sad', 'Breaking News - Sad', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',    0, 'base_image',   'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,          NULL,  NULL,      0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'banner_frame',  1, 'banner_frame', 'shape', 60, 832,  385,  60,   1.0, 0, true, false, NULL,          NULL,  '#FF3C51', 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'banner_text',   2, 'banner_text',  'text',  60, 832,  385,  60,   1.0, 0, true, true,  'banner_text', NULL,  NULL,      0, 'Saira SemiCondensed', 700,  36,   '#FFFFFF', 'left', 1.0),
    (_t, 'logo',         10, 'logo',         'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,          _logo, NULL,      0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',      3, 'text_box',     'text',  60, 922,  796,  305,  1.0, 0, true, true,  'headline',    NULL,  NULL,      0, 'Saira SemiCondensed', 700,  75,   '#F5F6FC', 'left', 1.0),
    (_t, 'credit',        4, 'credit',       'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',      NULL,  NULL,      0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 3. breaking_news_neutral ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('breaking_news_neutral', 'Breaking News - Neutral', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',    0, 'base_image',   'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,          NULL,  NULL,      0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'banner_frame',  1, 'banner_frame', 'shape', 60, 895,  385,  60,   1.0, 0, true, false, NULL,          NULL,  '#FF3C51', 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'banner_text',   2, 'banner_text',  'text',  60, 895,  385,  60,   1.0, 0, true, true,  'banner_text', NULL,  NULL,      0, 'Saira SemiCondensed', 700,  36,   '#FFFFFF', 'left', 1.0),
    (_t, 'logo',         10, 'logo',         'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,          _logo, NULL,      0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',      3, 'text_box',     'text',  60, 985,  960,  235,  1.0, 0, true, true,  'headline',    NULL,  NULL,      0, 'Saira SemiCondensed', 700,  75,   '#F5F6FC', 'left', 1.0),
    (_t, 'credit',        4, 'credit',       'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',      NULL,  NULL,      0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 4. breaking_news_shape ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('breaking_news_shape', 'Breaking News - Shape', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'banner_frame',  1, 'banner_frame', 'shape', 60, 933,  385,  60,   1.0, 0, true, false, NULL,          NULL,  '#FF3C51', 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'banner_text',   2, 'banner_text',  'text',  60, 933,  385,  60,   1.0, 0, true, true,  'banner_text', NULL,  NULL,      0, 'Saira SemiCondensed', 700,  36,   '#FFFFFF', 'left', 1.0),
    (_t, 'logo',         10, 'logo',         'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,          _logo, NULL,      0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',      3, 'text_box',     'text',  60, 1018, 960,  221,  1.0, 0, true, true,  'headline',    NULL,  NULL,      0, 'Saira SemiCondensed', 700,  75,   '#F5F6FC', 'left', 1.0),
    (_t, 'credit',        4, 'credit',       'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',      NULL,  NULL,      0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 5. news_carousel_1 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('news_carousel_1', 'News Carousel 1', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',  0, 'base_image', 'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',       10, 'logo',       'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',    3, 'text_box',   'text',  60, 876,  796,  274,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Saira SemiCondensed', 700,  65,   '#F5F6FC', 'left', 1.0),
    (_t, 'subtitle',    4, 'subtitle',   'text',  60, 1210, 800,  43,   1.0, 0, true, true,  'subtitle', NULL,  NULL, 0, 'Montserrat',          500,  36,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',      5, 'credit',     'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 6. news_carousel_2 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('news_carousel_2', 'News Carousel 2', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',  0, 'base_image', 'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',       10, 'logo',       'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',    3, 'text_box',   'text',  60, 1076, 960,  179,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Montserrat', 500,  36,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',      4, 'credit',     'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat', 500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 7. news_carousel_4 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('news_carousel_4', 'News Carousel 4', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'logo',      10, 'logo',     'image', 60, 69,  140, 99,  1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',   1, 'text_box', 'text',  60, 329, 798, 135, 1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Saira SemiCondensed', 700,  65,   '#F5F6FC', 'left', 1.0),
    (_t, 'subtitle',   2, 'subtitle', 'text',  60, 494, 796, 527, 1.0, 0, true, true,  'subtitle', NULL,  NULL, 0, 'Montserrat',          600,  40,   '#F5F6FC', 'left', 1.2);

  -- ======== 8. news_carousel_5 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('news_carousel_5', 'News Carousel 5', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',  0, 'base_image', 'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',       10, 'logo',       'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',    3, 'text_box',   'text',  60, 1016, 960,  239,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Montserrat', 500,  36,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',      4, 'credit',     'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat', 500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 9. news_carousel_6 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('news_carousel_6', 'News Carousel 6', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',  0, 'base_image', 'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',       10, 'logo',       'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',    3, 'text_box',   'text',  60, 1016, 960,  239,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Montserrat', 500,  36,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',      4, 'credit',     'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat', 500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 10. lifestyle_1 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('lifestyle_1', 'Lifestyle 1', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',  0, 'base_image', 'image', 0,   0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',       10, 'logo',       'image', 60,  69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',    3, 'text_box',   'text',  224, 906,  796,  217,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Saira SemiCondensed', 700,  75,   '#F5F6FC', 'left', 1.0),
    (_t, 'subtitle',    4, 'subtitle',   'text',  224, 1153, 796,  96,   1.0, 0, true, true,  'subtitle', NULL,  NULL, 0, 'Montserrat',          500,  30,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',      5, 'credit',     'text',  27,  1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 11. lifestyle_2 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('lifestyle_2', 'Lifestyle 2 - Quote', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'logo',           10, 'logo',          'image', 60, 69,   140, 99,  1.0, 0, true, false, NULL,            _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'quote_text',      1, 'quote_text',    'text',  60, 378,  796, 527, 1.0, 0, true, true,  'quote_text',    NULL,  NULL, 0, 'Saira SemiCondensed', 500,  60,   '#12122E', 'left', 1.0),
    (_t, 'speaker_name',    2, 'speaker_name',  'text',  60, 994,  798, 43,  1.0, 0, true, true,  'speaker_name',  NULL,  NULL, 0, 'Montserrat',          700,  36,   '#12122E', 'left', 1.2),
    (_t, 'speaker_title',   3, 'speaker_title', 'text',  60, 1037, 798, 43,  1.0, 0, true, true,  'speaker_title', NULL,  NULL, 0, 'Montserrat',          500,  30,   '#12122E', 'left', 1.2);

  -- ======== 12. timeline_1 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('timeline_1', 'Timeline 1', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',  0, 'base_image', 'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',       10, 'logo',       'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',    2, 'text_box',   'text',  60, 247,  632,  222,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Saira SemiCondensed', 700,  75,   '#F5F6FC', 'left', 1.0),
    (_t, 'credit',      3, 'credit',     'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 13. timeline_2 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('timeline_2', 'Timeline 2', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',   0, 'base_image',  'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',        10, 'logo',        'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',     3, 'text_box',    'text',  60, 929,  960,  172,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Montserrat', 500,  36,   '#F5F6FC', 'left', 1.2),
    (_t, 'date_label',   4, 'date_label',  'text',  70, 837,  400,  48,   1.0, 0, true, true,  'date',     NULL,  NULL, 0, 'Montserrat', 700,  40,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',       5, 'credit',      'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat', 500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 14. timeline_3 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('timeline_3', 'Timeline 3', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',   0, 'base_image',  'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',        10, 'logo',        'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',     3, 'text_box',    'text',  60, 929,  960,  172,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Montserrat', 500,  36,   '#F5F6FC', 'left', 1.2),
    (_t, 'date_label',   4, 'date_label',  'text',  70, 837,  400,  48,   1.0, 0, true, true,  'date',     NULL,  NULL, 0, 'Montserrat', 700,  40,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',       5, 'credit',      'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat', 500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 15. timeline_4 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('timeline_4', 'Timeline 4', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',   0, 'base_image',  'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',        10, 'logo',        'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,        NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',     3, 'text_box',    'text',  60, 929,  960,  172,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Montserrat', 500,  36,   '#F5F6FC', 'left', 1.2),
    (_t, 'date_label',   4, 'date_label',  'text',  70, 837,  400,  48,   1.0, 0, true, true,  'date',     NULL,  NULL, 0, 'Montserrat', 700,  40,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',       5, 'credit',      'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat', 500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 16. instagram_post_9 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('instagram_post_9', 'Instagram Post 9', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'base_image',  0, 'base_image', 'image', 0,  0,    1080, 1350, 1.0, 0, true, true,  NULL,       NULL,  NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'logo',       10, 'logo',       'image', 60, 69,   140,  99,   1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',    3, 'text_box',   'text',  60, 232,  632,  89,   1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Saira SemiCondensed', 700,  75,   '#FF3C51', 'left', 1.0),
    (_t, 'subtitle',    4, 'subtitle',   'text',  60, 351,  796,  72,   1.0, 0, true, true,  'subtitle', NULL,  NULL, 0, 'Montserrat',          600,  45,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',      5, 'credit',     'text',  27, 1310, 500,  25,   1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 17. instagram_post_12 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('instagram_post_12', 'Instagram Post 12', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'logo',      10, 'logo',     'image', 60, 69,   140, 99,  1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'text_box',   1, 'text_box', 'text',  60, 465,  960, 89,  1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Saira SemiCondensed', 700,  75,   '#FF3C51', 'left', 1.0),
    (_t, 'subtitle',   2, 'subtitle', 'text',  60, 584,  796, 301, 1.0, 0, true, true,  'subtitle', NULL,  NULL, 0, 'Montserrat',          500,  36,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',     3, 'credit',   'text',  27, 1310, 500, 25,  1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 18. circle_shape_2 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('circle_shape_2', 'Circle Shape 2', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'logo',        10, 'logo',       'image', 60,  69,   140,  99,   1.0, 0, true, false, NULL,        _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'base_image',   0, 'base_image', 'image', 247, -194, 1086, 1086, 1.0, 0, true, true,  NULL,        NULL,  NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'headline',     2, 'headline',   'text',  60,  915,  960,  72,   1.0, 0, true, true,  'headline',  NULL,  NULL, 0, 'Saira SemiCondensed', 700,  60,   '#F5F6FC', 'left', 1.0),
    (_t, 'body_text',    3, 'body_text',  'text',  60,  1017, 960,  252,  1.0, 0, true, true,  'body_text', NULL,  NULL, 0, 'Montserrat',          500,  30,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',       4, 'credit',     'text',  27,  1310, 500,  25,   1.0, 0, true, true,  'credit',    NULL,  NULL, 0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 19. circle_shape_3 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('circle_shape_3', 'Circle Shape 3', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'logo',        10, 'logo',       'image', 60,  69,   140, 99,  1.0, 0, true, false, NULL,        _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'base_image',   0, 'base_image', 'image', 375, 623,  909, 909, 1.0, 0, true, true,  NULL,        NULL,  NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'headline',     2, 'headline',   'text',  60,  206,  960, 72,  1.0, 0, true, true,  'headline',  NULL,  NULL, 0, 'Saira SemiCondensed', 700,  60,   '#F5F6FC', 'left', 1.0),
    (_t, 'body_text',    3, 'body_text',  'text',  60,  308,  960, 252, 1.0, 0, true, true,  'body_text', NULL,  NULL, 0, 'Montserrat',          500,  30,   '#F5F6FC', 'left', 1.2),
    (_t, 'credit',       4, 'credit',     'text',  27,  1310, 500, 25,  1.0, 0, true, true,  'credit',    NULL,  NULL, 0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 20. circle_shape_4 ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('circle_shape_4', 'Circle Shape 4', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'logo',       10, 'logo',      'image', 60,  69,  140, 99,  1.0, 0, true, false, NULL,        _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'headline',    1, 'headline',  'text',  224, 300, 798, 65,  1.0, 0, true, true,  'headline',  NULL,  NULL, 0, 'Saira SemiCondensed', 700,  65,   '#F5F6FC', 'left', 1.0),
    (_t, 'body_text',   2, 'body_text', 'text',  224, 395, 632, 684, 1.0, 0, true, true,  'body_text', NULL,  NULL, 0, 'Montserrat',          500,  30,   '#F5F6FC', 'left', 1.2);

  -- ======== 21. weather_color_overlay ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('weather_color_overlay', 'Weather - Color Overlay', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO _t;
  DELETE FROM system_template_layers WHERE template_id = _t;
  INSERT INTO system_template_layers (template_id, layer_key, layer_order, name, layer_type, x, y, width, height, opacity, rotation, visible, requires_input, input_name, asset_url, fill_color, border_radius, font_family, font_weight, font_size, text_color, text_align, line_height) VALUES
    (_t, 'logo',      10, 'logo',     'image', 60,  69,   140, 99,  1.0, 0, true, false, NULL,       _logo, NULL, 0, NULL,                  NULL, NULL, NULL,      NULL,   NULL),
    (_t, 'banner',     1, 'banner',   'text',  224, 472,  632, 60,  1.0, 0, true, true,  'banner',   NULL,  NULL, 0, 'Saira SemiCondensed', 700,  36,   '#F5F6FC', 'left', 1.0),
    (_t, 'text_box',   2, 'text_box', 'text',  224, 562,  632, 315, 1.0, 0, true, true,  'headline', NULL,  NULL, 0, 'Saira SemiCondensed', 700,  75,   '#F5F6FC', 'left', 1.0),
    (_t, 'credit',     3, 'credit',   'text',  27,  1310, 500, 25,  1.0, 0, true, true,  'credit',   NULL,  NULL, 0, 'Montserrat',          500,  15,   '#F5F6FC', 'left', 1.2);

  -- ======== 22-25. end slides (no layers) ========
  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('end_slide_1', 'End Slide 1', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now();

  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('end_slide_2', 'End Slide 2', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now();

  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('end_slide_3', 'End Slide 3', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now();

  INSERT INTO system_templates (template_slug, name, width, height, background_type, background_color)
  VALUES ('end_slide_4', 'End Slide 4', 1080, 1350, 'solid', '#12122E')
  ON CONFLICT (template_slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now();

  RAISE NOTICE 'Done: 25 system templates, 95 layers inserted.';

END $$;
