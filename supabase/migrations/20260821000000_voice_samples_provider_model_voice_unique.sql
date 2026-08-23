-- Voice IDs are provider-native, not globally owned. The page and seeder join
-- previews by provider + model + voice ID, so this constraint must match that
-- identity. The old global unique constraint also means existing rows cannot
-- contain duplicates that would prevent this replacement.
ALTER TABLE public.voice_samples
  DROP CONSTRAINT IF EXISTS voice_samples_voice_id_key;

-- Postgres has no ADD CONSTRAINT IF NOT EXISTS, and DDL here is hand-run against production:
-- a re-run after a partial apply must not abort. DROP-then-ADD is idempotent and, because the
-- column list is identical, re-adding rebuilds the same index.
ALTER TABLE public.voice_samples
  DROP CONSTRAINT IF EXISTS voice_samples_provider_model_voice_id_key;

ALTER TABLE public.voice_samples
  ADD CONSTRAINT voice_samples_provider_model_voice_id_key
  UNIQUE (provider, model, voice_id);
