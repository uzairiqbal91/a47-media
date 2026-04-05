-- Add metadata JSONB column to runs table for storing Figma template assignments
-- and other extensible per-run configuration
ALTER TABLE runs ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}';
