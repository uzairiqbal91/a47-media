-- Create figma_templates and figma_template_layers tables
-- Replaces VPS JSON storage with proper relational DB

-- figma_templates: One row per uploaded Figma frame/template
CREATE TABLE IF NOT EXISTS figma_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  template_slug text NOT NULL,
  width int NOT NULL,
  height int NOT NULL,
  background_type text NOT NULL DEFAULT 'none',
  background_color text,
  background_stops jsonb,
  preview_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (publisher_id, template_slug)
);

CREATE INDEX IF NOT EXISTS idx_figma_templates_publisher
  ON figma_templates(publisher_id);

-- figma_template_layers: One row per layer within a template
CREATE TABLE IF NOT EXISTS figma_template_layers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES figma_templates(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_figma_template_layers_template
  ON figma_template_layers(template_id);

-- RLS Policies
ALTER TABLE figma_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE figma_template_layers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own templates"
  ON figma_templates FOR SELECT
  USING (publisher_id = auth.uid());

CREATE POLICY "Users can insert own templates"
  ON figma_templates FOR INSERT
  WITH CHECK (publisher_id = auth.uid());

CREATE POLICY "Users can update own templates"
  ON figma_templates FOR UPDATE
  USING (publisher_id = auth.uid());

CREATE POLICY "Users can delete own templates"
  ON figma_templates FOR DELETE
  USING (publisher_id = auth.uid());

CREATE POLICY "Users can view layers of own templates"
  ON figma_template_layers FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM figma_templates
      WHERE figma_templates.id = figma_template_layers.template_id
        AND figma_templates.publisher_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert layers for own templates"
  ON figma_template_layers FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM figma_templates
      WHERE figma_templates.id = figma_template_layers.template_id
        AND figma_templates.publisher_id = auth.uid()
    )
  );

CREATE POLICY "Users can update layers of own templates"
  ON figma_template_layers FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM figma_templates
      WHERE figma_templates.id = figma_template_layers.template_id
        AND figma_templates.publisher_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete layers of own templates"
  ON figma_template_layers FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM figma_templates
      WHERE figma_templates.id = figma_template_layers.template_id
        AND figma_templates.publisher_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION update_figma_templates_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER figma_templates_updated_at
  BEFORE UPDATE ON figma_templates
  FOR EACH ROW
  EXECUTE FUNCTION update_figma_templates_updated_at();
