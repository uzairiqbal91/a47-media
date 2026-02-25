-- Add brand_synthesis JSONB column to publishers table.
-- Stores the AI-generated summary of what the system knows about a user's brand
-- (extracted from their uploaded brand knowledge documents + lens).
ALTER TABLE publishers ADD COLUMN IF NOT EXISTS brand_synthesis JSONB;
