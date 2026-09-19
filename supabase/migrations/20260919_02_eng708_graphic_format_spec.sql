-- ENG-708 (PR B1): seed the "Graphic" format spec — one picture for any single-picture ask.
--
-- `runs.format_spec_id` is a NOT-NULL FK, so a Graphic run needs a real spec row to anchor to;
-- the per-run request (the operator's words, the shape) lives in `runs.metadata.format_intent`
-- exactly as it does for carousels. `presetSpecNameForMediaModality('image')` resolves this row
-- by name with `is_active = true`, so it is ACTIVE — unlike "Custom Text", nothing user-facing
-- enumerates active graphic specs any more (the pickers that comment refers to are gone), and the
-- media preset lookup filters on the flag.
--
-- Apply to STAGING FIRST (previews read the staging database, and a missing row makes the agent
-- refuse a Graphic request rather than silently anchoring another spec), then production, before
-- the PR merges.
--
-- Idempotent via the UNIQUE (format, spec_name) constraint, so replay is safe.
INSERT INTO public.format_specs (format, spec_name, spec_details, is_active)
VALUES (
  'graphic',
  'Graphic',
  '{"aspect_ratio": "4:5", "notes": "One picture — graphic, infographic, diagram, cover. Stored like a 1-slide carousel; the shape and brief live in runs.metadata.format_intent"}'::jsonb,
  true
)
ON CONFLICT (format, spec_name) DO NOTHING;

-- Verify (run against BOTH databases; expected: one row, is_active t):
--   SELECT id, is_active, spec_details FROM public.format_specs WHERE format = 'graphic' AND spec_name = 'Graphic';
