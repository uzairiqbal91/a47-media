-- ============================================
-- Video Overlay Templates (renamed from ae_templates per C1)
-- Shared catalog of AE templates for video generation.
-- NOT user-scoped — all editors can read, only service_role can write.
-- C12: .aep files in PRIVATE bucket, previews in PUBLIC bucket.
-- ============================================

-- 1. Create table
CREATE TABLE IF NOT EXISTS public.video_overlay_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL DEFAULT 'overlay'
    CHECK (category IN ('overlay', 'caption', 'transition', 'intro', 'outro')),
  tags TEXT[] DEFAULT '{}',
  preview_url TEXT,
  thumbnail_url TEXT,
  dimensions JSONB NOT NULL DEFAULT '{}',
  duration REAL,
  fps REAL,
  fields JSONB DEFAULT '{}',
  fonts_required TEXT[] DEFAULT '{}',
  source TEXT DEFAULT 'custom',
  aep_bucket_path TEXT NOT NULL,
  file_size_bytes BIGINT,
  content_hash TEXT,
  schema_version INTEGER DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'deprecated', 'draft')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Indexes
CREATE INDEX IF NOT EXISTS idx_video_overlay_templates_category ON public.video_overlay_templates(category);
CREATE INDEX IF NOT EXISTS idx_video_overlay_templates_status ON public.video_overlay_templates(status);
CREATE INDEX IF NOT EXISTS idx_video_overlay_templates_tags ON public.video_overlay_templates USING GIN(tags);

-- 3. Updated_at trigger (function already exists from earlier migration)
DROP TRIGGER IF EXISTS video_overlay_templates_updated_at ON public.video_overlay_templates;
CREATE TRIGGER video_overlay_templates_updated_at
  BEFORE UPDATE ON public.video_overlay_templates
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 4. RLS — public read for active templates, service_role handles writes
ALTER TABLE public.video_overlay_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read active overlay templates"
  ON public.video_overlay_templates FOR SELECT
  USING (status = 'active');

-- No INSERT/UPDATE/DELETE policies — only service_role can write (bypasses RLS)

-- ============================================
-- Storage: TWO buckets (C12 — licensed .aep files must not be publicly redistributable)
-- ============================================

-- 5a. PRIVATE bucket for .aep files (licensed assets, signed URLs for download)
INSERT INTO storage.buckets (id, name, public)
VALUES ('video_overlay_templates', 'video_overlay_templates', false)
ON CONFLICT (id) DO NOTHING;

-- 5b. PUBLIC bucket for preview/thumbnail images (no license issue on derived renders)
INSERT INTO storage.buckets (id, name, public)
VALUES ('video_overlay_previews', 'video_overlay_previews', true)
ON CONFLICT (id) DO NOTHING;

-- 6a. Storage policies — PRIVATE .aep bucket
-- Authenticated users can upload (admin check is in API route)
CREATE POLICY "Auth users can upload overlay templates"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'video_overlay_templates'
    AND auth.role() = 'authenticated'
  );

-- Authenticated users can update/overwrite
CREATE POLICY "Auth users can update overlay templates"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'video_overlay_templates'
    AND auth.role() = 'authenticated'
  );

-- Authenticated users can download .aep (read)
CREATE POLICY "Auth users can read overlay templates"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'video_overlay_templates'
    AND auth.role() = 'authenticated'
  );

-- 6b. Storage policies — PUBLIC preview bucket
CREATE POLICY "Public read overlay previews"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'video_overlay_previews');

CREATE POLICY "Auth users can upload overlay previews"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'video_overlay_previews'
    AND auth.role() = 'authenticated'
  );

CREATE POLICY "Auth users can update overlay previews"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'video_overlay_previews'
    AND auth.role() = 'authenticated'
  );
