-- ENG-708 (PR A): retire the standalone Infographic machine.
--
-- Three data facts have to change BEFORE the code that removes the machine deploys, and this file
-- is applied to prod AND staging immediately before that merge (outside the 07:00 / 13:00 UTC
-- editorial dispatch windows):
--
--   1. `format_specs.Infographic` is switched off, never deleted — 71 prod runs reference it and
--      `runs.format_spec_id` is ON DELETE RESTRICT. Nothing anchors to it once the code lands:
--      `modality:"image"` resolves to `Single-page carousel` (PR A) and later to `Graphic` (PR B).
--   2. `client_workspaces.agent_config.preferredFormats` loses the value `'infographic'` (one prod
--      workspace carries it). The PR narrows that zod enum, and a stored value outside the enum
--      makes `agentConfigSchema.safeParse` fail, which `tool-policy.ts` turns into a thrown
--      ToolPolicyReadError — chat would break for that workspace. Data first, enum second.
--   3. The historical infographic pieces (65 `content_outputs` rows on Infographic runs, 60 with a
--      stored picture) are marked `is_current = false`. That is the "hidden from the feed"
--      decision: every feed/list surface already selects `is_current = true`, so no filter code
--      is needed, and nothing is deleted here. Their picture data goes in the later A′ migration.
--
-- Rollback (if PR A is reverted while this stayed applied — the inverse, in order):
--   UPDATE public.content_outputs co SET is_current = true
--     FROM public.runs r JOIN public.format_specs f ON f.id = r.format_spec_id
--     WHERE co.run_id = r.id AND f.format = 'graphic' AND f.spec_name = 'Infographic'
--       AND co.version_number = (SELECT max(version_number) FROM public.content_outputs WHERE run_id = co.run_id);
--   UPDATE public.client_workspaces SET agent_config = jsonb_set(agent_config, '{preferredFormats}',
--     (agent_config->'preferredFormats') || '["infographic"]'::jsonb)
--     WHERE id = '<the workspace id printed by the verify block>';
--   UPDATE public.format_specs SET is_active = true WHERE format = 'graphic' AND spec_name = 'Infographic';
-- Reverting the code WITHOUT the inverse leaves an inactive Infographic spec under a live
-- `modality:"image"` intake, whose category fallback would silently anchor "Carousel 10".

BEGIN;

-- 1. Switch the preset off.
UPDATE public.format_specs
SET is_active = false
WHERE format = 'graphic' AND spec_name = 'Infographic';

-- 2. Strip the retired preference value. `jsonb - text` removes every matching string element.
UPDATE public.client_workspaces
SET agent_config = jsonb_set(
  agent_config,
  '{preferredFormats}',
  (agent_config->'preferredFormats') - 'infographic'
)
WHERE jsonb_typeof(agent_config->'preferredFormats') = 'array'
  AND agent_config->'preferredFormats' ? 'infographic';

-- 3. Hide the historical pieces from every current-only surface.
UPDATE public.content_outputs co
SET is_current = false
FROM public.runs r
JOIN public.format_specs f ON f.id = r.format_spec_id
WHERE co.run_id = r.id
  AND f.format = 'graphic'
  AND f.spec_name = 'Infographic'
  AND co.is_current = true;

COMMIT;

-- Verify (run against BOTH databases; expected: is_active f, 0 workspaces, 0 current rows):
--   SELECT is_active FROM public.format_specs WHERE format = 'graphic' AND spec_name = 'Infographic';
--   SELECT count(*) FROM public.client_workspaces WHERE agent_config->'preferredFormats' ? 'infographic';
--   SELECT count(*) FROM public.content_outputs co
--     JOIN public.runs r ON r.id = co.run_id
--     JOIN public.format_specs f ON f.id = r.format_spec_id
--     WHERE f.spec_name = 'Infographic' AND co.is_current = true;
