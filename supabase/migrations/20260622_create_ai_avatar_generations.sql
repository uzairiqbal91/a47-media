-- ============================================================
-- AI Avatar Studio — ai_avatar_generations table + refund RPC + consent trigger
-- For the /dashboard/ai-avatars page (HeyGen Avatar IV + ElevenLabs)
-- Plan:  docs/plans/2026-06-22-feat-heygen-avatar-studio-plan.md
-- Spike: docs/reference/heygen-avatar-iv-api.md
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor (never apply_migration via MCP).
-- ⚠ DEPLOY GATE — do NOT deploy the app code until BOTH the table AND refund_avatar_credits
--   below exist, or every refund will throw and be swallowed → silent credit loss.
-- ============================================================

-- 1. Table -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_avatar_generations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- source: a curated preset (closed allowlist) or a user-uploaded portrait
  avatar_source         TEXT NOT NULL CHECK (avatar_source IN ('preset', 'upload')),
  preset_id             TEXT,                     -- set when avatar_source='preset'
  portrait_url          TEXT,                     -- committed Supabase copy when avatar_source='upload'

  -- HeyGen asset handles (persisted as created, for failure cleanup)
  heygen_image_key      TEXT,
  heygen_audio_asset_id TEXT,

  voice_slug            TEXT NOT NULL,
  script                TEXT NOT NULL CHECK (char_length(script) BETWEEN 1 AND 900),

  audio_duration_sec    INTEGER CHECK (audio_duration_sec IS NULL OR audio_duration_sec > 0),
  final_duration_sec    INTEGER,

  -- billing (deduct-after-TTS on exact seconds; full refund on failure)
  credits_charged       INTEGER NOT NULL DEFAULT 0 CHECK (credits_charged >= 0),
  credits_refunded      BOOLEAN NOT NULL DEFAULT false,

  status                TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending','processing','downloading','completed','failed','cancelled')),
  external_task_id      TEXT,                     -- HeyGen video_id
  storage_path          TEXT,                     -- permanent Supabase path after reupload
  video_url             TEXT,                     -- HeyGen CDN first, then Supabase
  thumbnail_url         TEXT,
  reupload_status       TEXT,

  completed_via         TEXT CHECK (completed_via IS NULL OR completed_via IN ('poll','webhook')),
  error_code            TEXT CHECK (error_code IS NULL OR error_code IN ('retryable','content_reject','provider','timeout')),
  error_message         TEXT,

  -- consent audit (uploads only); immutable once set (trigger below)
  consent_given_at      TIMESTAMPTZ,

  processing_started_at TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ,

  -- uploads require consent; presets do not
  CONSTRAINT ai_avatar_consent_required
    CHECK (avatar_source = 'preset' OR consent_given_at IS NOT NULL),
  -- a submitted (rendering) row must have a start clock for the two-clock stale timeout
  CONSTRAINT ai_avatar_processing_clock
    CHECK (status NOT IN ('processing','downloading') OR processing_started_at IS NOT NULL)
);

-- 2. Indexes ---------------------------------------------------------------
-- history list (user-scoped, newest first)
CREATE INDEX IF NOT EXISTS idx_ai_avatar_gens_history
  ON public.ai_avatar_generations(publisher_id, status, created_at DESC);
-- webhook/poll lookup by HeyGen video id
CREATE INDEX IF NOT EXISTS idx_ai_avatar_gens_task
  ON public.ai_avatar_generations(external_task_id);
-- global active-count gate (reject-when-full) + future drain
CREATE INDEX IF NOT EXISTS idx_ai_avatar_gens_active
  ON public.ai_avatar_generations(status)
  WHERE status IN ('processing','downloading');

-- 3. updated_at trigger ----------------------------------------------------
-- Reuse the shared update_updated_at_column() (created by an earlier migration).
-- Do NOT CREATE OR REPLACE it — that would silently modify the shared function.
DROP TRIGGER IF EXISTS ai_avatar_generations_updated_at ON public.ai_avatar_generations;
CREATE TRIGGER ai_avatar_generations_updated_at
  BEFORE UPDATE ON public.ai_avatar_generations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 4. consent immutability trigger -----------------------------------------
-- Once consent_given_at is set, it can never be changed (likeness-use audit integrity).
CREATE OR REPLACE FUNCTION prevent_avatar_consent_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.consent_given_at IS NOT NULL
     AND NEW.consent_given_at IS DISTINCT FROM OLD.consent_given_at THEN
    RAISE EXCEPTION 'consent_given_at is immutable once set';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ai_avatar_consent_immutable ON public.ai_avatar_generations;
CREATE TRIGGER ai_avatar_consent_immutable
  BEFORE UPDATE ON public.ai_avatar_generations
  FOR EACH ROW EXECUTE FUNCTION prevent_avatar_consent_change();

-- 5. RLS — SELECT-only for clients ----------------------------------------
-- This is a billing-bearing table: all writes go through createServiceClient()
-- (service_role bypasses RLS). Clients may only READ their own rows. Do NOT add
-- owner INSERT/UPDATE/DELETE policies — they would let a user forge
-- credits_refunded=true / status=completed on their own row.
ALTER TABLE public.ai_avatar_generations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own ai avatars" ON public.ai_avatar_generations;
CREATE POLICY "Users can view own ai avatars"
  ON public.ai_avatar_generations FOR SELECT
  USING (auth.uid() = publisher_id);

-- 6. refund_avatar_credits RPC --------------------------------------------
-- Variable-amount refund with atomic idempotency, targeting ai_avatar_generations.
-- NOTE 1: refund_credits() hardcodes ai_video_generations in its guard body, so it
--   CANNOT be reused for this table — reuse would silently skip the refund. Hence this
--   dedicated function whose guard flips ai_avatar_generations.credits_refunded.
-- NOTE 2: credit_transactions.related_run_id is FK'd to runs(id). The video helper
--   passes a *generation* id there, which violates the FK and silently rolls back the
--   whole refund (the known ai-video-credit-refund-bug). Avatars have no run, so we
--   insert related_run_id = NULL and keep the gen id in the description for audit.
CREATE OR REPLACE FUNCTION refund_avatar_credits(
  p_publisher_id  UUID,
  p_amount        INTEGER,
  p_description   TEXT DEFAULT 'AI Avatar refund',
  p_avatar_gen_id UUID DEFAULT NULL   -- atomically set credits_refunded; -1 sentinel if already refunded
) RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Atomic idempotency: scope to publisher to prevent cross-user flips
  IF p_avatar_gen_id IS NOT NULL THEN
    UPDATE public.ai_avatar_generations
    SET credits_refunded = true
    WHERE id = p_avatar_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  UPDATE public.credits
  SET balance = balance + p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  -- related_run_id intentionally NULL (FK to runs; avatars are not runs)
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, NULL, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- service_role only (called from API routes via createServiceClient)
REVOKE EXECUTE ON FUNCTION public.refund_avatar_credits FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.refund_avatar_credits FROM anon;
REVOKE EXECUTE ON FUNCTION public.refund_avatar_credits FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.refund_avatar_credits TO service_role;

-- 7. Storage bucket: ai_avatars -------------------------------------------
-- Public read (served via public URLs). Holds committed portraits + reuploaded videos.
-- Writes are service-role only (createServiceClient bypasses storage RLS) → no owner
-- write policies needed. Size limit accommodates reuploaded 1080p videos; portraits are
-- additionally compressed client-side + magic-byte checked server-side.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ai_avatars', 'ai_avatars', true,
  52428800,  -- 50 MB
  ARRAY['image/jpeg','image/png','image/webp','video/mp4']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
