-- Add podcast (2-person conversational) format spec
INSERT INTO format_specs (format, spec_name, spec_details)
VALUES (
  'audio',
  'Podcast (2-person, 5-10 min)',
  '{"speakers": 2, "duration_range": "5-10 min", "style": "conversational"}'::jsonb
);
