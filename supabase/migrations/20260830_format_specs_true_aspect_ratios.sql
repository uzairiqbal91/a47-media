-- format_specs.spec_details told the model the wrong shape for every graphic format.
--
-- `spec_details` is not configuration — nothing reads it structurally. Its ONE consumer is
-- `pipeline.ts`, which stringifies it into the angle-generation prompt ("Spec Details: {...}").
-- So a wrong value here is a wrong fact given to a model, every run, silently.
--
-- What the renderers actually produce:
--   * Infographic          -> 9:16. `graphics-queue.ts` defaults `aspectRatio = '9:16'` and only an
--                             AUTOMATION can override it; a chat run has no `automation_id`, so it
--                             never enters that branch. The stored '2:3' was never reachable — it is
--                             not even a key in `ASPECT_RATIO_DIMENSIONS`, so a caller asking for it
--                             falls back to 9:16 anyway. Verified against a rendered artifact:
--                             2160x3840.
--   * Every carousel spec  -> 4:5. `CAROUSEL_RENDER_WIDTH/HEIGHT` = 1080x1350 and the AI-reference
--                             renderer hardcodes the same, both requesting aspectRatio '4:5'.
--                             Verified against a rendered artifact: 1080x1350.
--
-- `slide_count` is left alone deliberately: it is ALSO not read from here (the live values come from
-- `CAROUSEL_SLIDE_COUNTS` in pipeline.ts), but it is already correct, so changing it would be churn.

UPDATE public.format_specs
SET spec_details = jsonb_set(spec_details, '{aspect_ratio}', '"9:16"')
WHERE spec_name = 'Infographic'
  AND spec_details ->> 'aspect_ratio' IS DISTINCT FROM '9:16';

UPDATE public.format_specs
SET spec_details = jsonb_set(spec_details, '{aspect_ratio}', '"4:5"')
WHERE format = 'graphic'
  AND spec_name <> 'Infographic'
  AND spec_details ->> 'aspect_ratio' IS DISTINCT FROM '4:5';
