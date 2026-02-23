-- Add lens_id column to automations table
-- Allows users to explicitly select which House Lens an automation uses
ALTER TABLE automations
ADD COLUMN IF NOT EXISTS lens_id UUID REFERENCES lenses(id) ON DELETE SET NULL;
