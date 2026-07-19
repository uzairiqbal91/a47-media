-- ============================================================
-- AI Avatar Studio — add the 'generated' avatar source
-- (GPT Image 2 generates a 9:16 portrait → HeyGen Avatar IV animates it).
-- Generated faces are AI-made (not a real person) → no consent required;
-- only user-uploaded photos require consent.
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor.
-- ============================================================

-- 1. Allow avatar_source = 'generated'
ALTER TABLE public.ai_avatar_generations
  DROP CONSTRAINT IF EXISTS ai_avatar_generations_avatar_source_check;
ALTER TABLE public.ai_avatar_generations
  ADD CONSTRAINT ai_avatar_generations_avatar_source_check
  CHECK (avatar_source IN ('preset', 'upload', 'generated'));

-- 2. Consent required ONLY for real uploaded photos (was: anything non-preset)
ALTER TABLE public.ai_avatar_generations
  DROP CONSTRAINT IF EXISTS ai_avatar_consent_required;
ALTER TABLE public.ai_avatar_generations
  ADD CONSTRAINT ai_avatar_consent_required
  CHECK (avatar_source <> 'upload' OR consent_given_at IS NOT NULL);
