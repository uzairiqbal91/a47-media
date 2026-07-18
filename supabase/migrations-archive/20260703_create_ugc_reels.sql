-- ============================================================
-- UGC Reel Generator — ugc_reels table + RLS + updated_at trigger + reel-music bucket
-- For the /dashboard/reels feature (HeyGen Avatar IV talking-head + AI b-roll + local handover stitch)
-- Plan: docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md (U1)
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor (never apply_migration via MCP).
-- ⚠ This file is idempotent; safe to re-run. After running, confirm it is tracked in
--   supabase_migrations.schema_migrations (or the next `db push` will hard-fail on existing objects).
--
-- Isolation note: this migration creates ONLY new objects (the ugc_reels table, its RLS/index/
-- trigger, and the reel-music bucket) plus an inbound FK to ai_avatar_generations. It does NOT
-- alter any story_* table, ai_video_generations, ai_image_generations, credits, or shared RPC.
-- It REFERENCES the shared update_updated_at_column() in a trigger — it must NEVER redefine it
-- (that function is used by all Story Studio tables + others).
-- ============================================================

-- 1. Table -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ugc_reels (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- format preset: talking-head UGC ad, or faceless (no presenter, VO + b-roll)
  reel_format           TEXT NOT NULL CHECK (reel_format IN ('ugc_ad','faceless')),

  -- talking-head presenter (ugc_ad only); NULL for faceless
  avatar_generation_id  UUID REFERENCES public.ai_avatar_generations(id) ON DELETE SET NULL,

  -- master voiceover WAV in Supabase (faceless standalone TTS); NULL for ugc_ad,
  -- whose master audio is the presenter MP4's own baked track
  voice_audio_path      TEXT,

  script                TEXT NOT NULL,

  -- derived A/B-roll timeline: { reelFormat, segments:[{kind, vinRole, startSec, endSec,
  --   brollShot?, overlay?, captionText}] } — see ReelSpec (src/lib/ai/reel/reel-models.ts)
  reel_spec             JSONB,

  -- generated b-roll clips (→ ai_video_generations.id); array, not a FK constraint
  broll_generation_ids  UUID[] NOT NULL DEFAULT '{}',

  music_track_id        TEXT,
  aspect_ratio          TEXT NOT NULL DEFAULT '9:16',

  status                TEXT NOT NULL DEFAULT 'deriving'
                          CHECK (status IN ('deriving','generating_assets','ready','failed')),

  -- graceful-fallback notices (e.g. a b-roll span that reverted to A-roll / held a frame)
  warnings              JSONB NOT NULL DEFAULT '[]'::jsonb,

  error_message         TEXT,

  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ
  -- NOTE: no "ugc_ad requires avatar" CHECK — the row is inserted FIRST (to store the
  -- derived spec), then the avatar is created and avatar_generation_id linked. The app
  -- flow enforces the linkage; a row-insert CHECK would fight the create-then-populate order.
);

-- 2. Indexes ---------------------------------------------------------------
-- history list (user-scoped, newest first)
CREATE INDEX IF NOT EXISTS idx_ugc_reels_history
  ON public.ugc_reels(publisher_id, status, created_at DESC);

-- 3. updated_at trigger ----------------------------------------------------
-- Reuse the shared update_updated_at_column() (created by an earlier migration).
-- Do NOT CREATE OR REPLACE it — that would silently modify the shared function
-- used by every Story Studio table and others.
DROP TRIGGER IF EXISTS ugc_reels_updated_at ON public.ugc_reels;
CREATE TRIGGER ugc_reels_updated_at
  BEFORE UPDATE ON public.ugc_reels
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 4. RLS — SELECT-only for clients ----------------------------------------
-- Billing-bearing, server-managed table: all writes go through createServiceClient()
-- (service_role bypasses RLS). Clients may only READ their own rows. Do NOT add owner
-- INSERT/UPDATE/DELETE policies — they would let a user forge status/spec on their own row.
-- (This mirrors ai_avatar_generations exactly; no block_client_writes trigger needed.)
ALTER TABLE public.ugc_reels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own reels" ON public.ugc_reels;
CREATE POLICY "Users can view own reels"
  ON public.ugc_reels FOR SELECT
  USING (auth.uid() = publisher_id);

-- 5. Storage bucket: reel-music -------------------------------------------
-- Public read (served via public URLs). Holds the curated royalty-free instrumental
-- tracks referenced by MUSIC_TRACKS. Writes are service-role / admin only.
-- (The faceless VO WAV reuses the existing ai_videos bucket like Story Studio narration;
--  b-roll keyframes reuse ai-generated-images; b-roll clips + presenter reuse existing buckets.)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'reel-music', 'reel-music', true,
  20971520,  -- 20 MB
  ARRAY['audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/aac','audio/ogg']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
