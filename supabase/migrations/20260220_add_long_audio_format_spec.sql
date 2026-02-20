-- Update audio format specs to finalized names and details
-- Audio Short and Audio Essay replace previous "Short audio (< 3 min)" and add new essay format
-- Podcast standardized to use notes + duration_min/duration_max like other specs

-- Rename "Short audio (< 3 min)" to "Audio Short" with updated spec_details
UPDATE format_specs
SET spec_name = 'Audio Short',
    spec_details = '{"notes": "1-3 minute audio clip", "duration_max": 180, "duration_min": 60}'::jsonb
WHERE format = 'audio' AND spec_name = 'Short audio (< 3 min)';

-- Insert Audio Essay if it doesn't already exist
INSERT INTO format_specs (format, spec_name, spec_details)
SELECT 'audio', 'Audio Essay', '{"notes": "10-30 minute audio essay", "duration_max": 1800, "duration_min": 600}'::jsonb
WHERE NOT EXISTS (
  SELECT 1 FROM format_specs WHERE format = 'audio' AND spec_name = 'Audio Essay'
);

-- Standardize Podcast spec_details to include notes and numeric duration fields
UPDATE format_specs
SET spec_details = '{"notes": "2-person conversational podcast", "speakers": 2, "style": "conversational", "duration_min": 300, "duration_max": 600}'::jsonb
WHERE format = 'audio' AND spec_name = 'Podcast (2-person, 5-10 min)';
