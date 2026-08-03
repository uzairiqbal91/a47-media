-- ============================================================
-- AI Voice Studio — ai_voice_generations table + refund RPC
-- For the /dashboard/ai-voice page (ILMU ilmu-tts-v2)
-- Plan: docs/plans/2026-08-03-001-feat-ai-voice-studio-plan.md
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor (never apply_migration via MCP).
-- ⚠ DEPLOY GATE — do NOT deploy the app code until BOTH the table AND refund_voice_credits
--   exist, or every refund throws and is swallowed → silent credit loss.
-- ⚠ The storage bucket is NOT here. It lives in
--   supabase/infrastructure/20260803_ensure_ai_voice_bucket.sql (the replay harness has
--   no storage schema). Apply that file too.
-- ============================================================

-- 0. PRE-FLIGHT PROBE — RESOLVED 2026-08-03, no action needed ---------------
-- Voice previews reuse the existing public.voice_samples table. Probed for a CHECK on
-- provider/model (this repo has been bitten twice: ai_image_generations.model and .size).
-- Result: only voice_samples_pkey, voice_samples_slug_key UNIQUE (slug), and
-- voice_samples_voice_id_key UNIQUE (voice_id). No CHECK on provider or model, so
-- 'ilmu' rows insert without widening anything. The two UNIQUE constraints are global
-- (not per-provider) — the seeding script in U5 must keep voice_id/slug collision-free.

-- 1. Table -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_voice_generations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Model and voice are NOT CHECK-constrained by design. src/lib/ai/ai-voice-models.ts is
  -- the allowlist and the route validates against it before insert. Every model CHECK in
  -- this repo (ai_video_generations, ai_image_generations) has produced a production 500
  -- when a model was added and the widening migration was forgotten. The closed sets below
  -- (status, error_code) ARE constrained — they are stable and not config-driven.
  model                 TEXT NOT NULL,
  voice_id              TEXT NOT NULL,

  -- Outer sanity bound only. The per-model cap (ILMU: 10,000) is enforced in code via
  -- maxCharsFor(model), so a future model with a larger cap needs no migration.
  input_text            TEXT NOT NULL CHECK (char_length(input_text) BETWEEN 1 AND 20000),

  -- Billing inputs, stored as charged so a refund never recomputes a drifting rate.
  word_count            INTEGER NOT NULL CHECK (word_count > 0),
  char_count            INTEGER NOT NULL CHECK (char_count > 0),
  credits_charged       INTEGER NOT NULL DEFAULT 0 CHECK (credits_charged >= 0),
  credits_refunded      BOOLEAN NOT NULL DEFAULT false,

  status                TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending','processing','completed','failed')),

  storage_path          TEXT,                 -- {publisher_id}/{id}.mp3 in the ai-voice bucket
  audio_url             TEXT,                 -- signed URL cache; regenerated on read when stale
  duration_sec          REAL CHECK (duration_sec IS NULL OR duration_sec > 0),

  error_code            TEXT CHECK (error_code IS NULL OR error_code IN ('provider','timeout','quota','validation')),
  error_message         TEXT,

  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ,

  -- A completed row must have produced an object; a failed row must say why.
  CONSTRAINT ai_voice_completed_has_audio
    CHECK (status <> 'completed' OR storage_path IS NOT NULL),
  CONSTRAINT ai_voice_failed_has_reason
    CHECK (status <> 'failed' OR error_code IS NOT NULL)
);

-- 2. Indexes ---------------------------------------------------------------
-- history list (user-scoped, newest first) — the only read path the studio has
CREATE INDEX IF NOT EXISTS idx_ai_voice_gens_history
  ON public.ai_voice_generations(publisher_id, created_at DESC);

-- 3. updated_at trigger ----------------------------------------------------
-- Reuse the shared update_updated_at_column(). Do NOT CREATE OR REPLACE it —
-- that would silently modify the shared function used by many tables.
DROP TRIGGER IF EXISTS ai_voice_generations_updated_at ON public.ai_voice_generations;
CREATE TRIGGER ai_voice_generations_updated_at
  BEFORE UPDATE ON public.ai_voice_generations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 4. RLS — SELECT-only for clients ----------------------------------------
-- Billing-bearing table: all writes go through createServiceClient() (service_role
-- bypasses RLS). Clients may only READ their own rows. Do NOT add owner
-- INSERT/UPDATE/DELETE policies — they would let a user forge credits_refunded=true
-- or status='completed' on their own row.
ALTER TABLE public.ai_voice_generations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own ai voice generations" ON public.ai_voice_generations;
CREATE POLICY "Users can view own ai voice generations"
  ON public.ai_voice_generations FOR SELECT
  USING (auth.uid() = publisher_id);

-- 4b. Table grants — assert them, don't infer them from the policy -----------
-- Supabase's ALTER DEFAULT PRIVILEGES hands anon/authenticated INSERT/UPDATE/DELETE
-- on every new table in `public`. On a billing-bearing table those writes are
-- currently stopped by ONE thing only: the absence of a write policy above. That is
-- a single edit away from being a hole, and the newer migrations in this repo
-- (20260728120000_agent_route_decisions.sql, brand_kit_assets) already close it
-- explicitly rather than relying on RLS to police a grant.
--
-- (TRUNCATE is NOT part of this: 20260715_revoke_truncate_public_grants.sql already
-- stripped it from the default ACL repo-wide — verified on prod 2026-08-03, where
-- anon/authenticated hold arwdxtm and not the D bit. The residue this closes is the
-- DML, not TRUNCATE.)
REVOKE ALL    ON TABLE public.ai_voice_generations FROM anon, authenticated;
GRANT  SELECT ON TABLE public.ai_voice_generations TO   authenticated;
GRANT  ALL    ON TABLE public.ai_voice_generations TO   service_role;

-- 5. refund_voice_credits RPC ---------------------------------------------
-- Variable-amount refund with atomic idempotency, targeting ai_voice_generations.
-- NOTE 1: refund_credits() hardcodes ai_video_generations in its guard body and
--   refund_avatar_credits() hardcodes ai_avatar_generations — neither can be reused
--   here; reuse would silently skip the refund. Hence this dedicated function.
-- NOTE 2: credit_transactions.related_run_id is FK'd to runs(id). Passing a generation
--   id there violates the FK and silently rolls the whole refund back (the known
--   ai-video-credit-refund bug). Voice generations are not runs → insert NULL and keep
--   the generation id in the description for audit.
CREATE OR REPLACE FUNCTION refund_voice_credits(
  p_publisher_id UUID,
  p_amount       INTEGER,
  p_description  TEXT DEFAULT 'AI Voice refund',
  p_voice_gen_id UUID DEFAULT NULL   -- atomically set credits_refunded; -1 sentinel if already refunded
) RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Atomic idempotency: scoped to publisher to prevent cross-user flips
  IF p_voice_gen_id IS NOT NULL THEN
    UPDATE public.ai_voice_generations
    SET credits_refunded = true
    WHERE id = p_voice_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  UPDATE public.credits
  SET balance = balance + p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  -- related_run_id intentionally NULL (FK to runs; voice generations are not runs)
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, NULL, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- service_role only (called from API routes via createServiceClient)
REVOKE EXECUTE ON FUNCTION public.refund_voice_credits FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.refund_voice_credits FROM anon;
REVOKE EXECUTE ON FUNCTION public.refund_voice_credits FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.refund_voice_credits TO service_role;

-- 6. Post-apply verification ----------------------------------------------
-- Expect: one row, and no error.
--   SELECT to_regclass('public.ai_voice_generations') AS table_exists,
--          (SELECT count(*) FROM pg_proc WHERE proname = 'refund_voice_credits') AS rpc_count;
