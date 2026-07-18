-- Stock voice preview metadata for reusable public samples.
CREATE TABLE IF NOT EXISTS voice_samples (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  voice_id TEXT NOT NULL UNIQUE,
  voice_label TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'dashscope',
  model TEXT NOT NULL,
  gender TEXT NOT NULL,
  description TEXT NOT NULL,
  sample_text TEXT NOT NULL,
  instructions_prompt TEXT NOT NULL,
  storage_bucket TEXT NOT NULL DEFAULT 'voice-samples',
  storage_path TEXT NOT NULL,
  public_url TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_voice_samples_voice_id ON voice_samples(voice_id);
CREATE INDEX IF NOT EXISTS idx_voice_samples_slug ON voice_samples(slug);
