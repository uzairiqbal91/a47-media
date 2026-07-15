-- Add a general short "Text Post" format spec.
--
-- APPLIED TO PROD 2026-07-15. This file is the record.
--
-- The agent's content generator resolves its coarse 'text' format by spec_name substring
-- (`.ilike('spec_name', '%text%')`), but every existing text spec is named "Blog Post Short",
-- "LinkedIn Post", "Newsletter", "Tweet Thread N" — NONE contains the word "text" — so a request for
-- format='text' matched no row and failed with "Format not found in database". "Text Post" is the
-- spec that coarse 'text' now resolves to. Idempotent so replay is safe.
INSERT INTO public.format_specs (format, spec_name, spec_details, is_active)
SELECT
  'text',
  'Text Post',
  '{"notes": "Short social text post", "word_count_min": 40, "word_count_max": 220}'::jsonb,
  true
WHERE NOT EXISTS (
  SELECT 1 FROM public.format_specs WHERE spec_name = 'Text Post'
);
