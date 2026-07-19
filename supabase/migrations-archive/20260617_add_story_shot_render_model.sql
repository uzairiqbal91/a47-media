-- Persist the chosen render model per shot so a batch/per-shot model choice
-- survives a closed tab and the SERVER drain renders on the right model.
-- Previously the model override lived only in client state (renderModelRef), so
-- the drain cron always auto-routed (HappyHorse for ref shots) — meaning
-- "render all on Seedance" couldn't complete server-side. NULL = auto-route.
-- LOAD-BEARING: submitShotRender now SELECTs render_model — run before deploy.
ALTER TABLE story_shots ADD COLUMN IF NOT EXISTS render_model TEXT;

-- Verification:
--   SELECT column_name, data_type FROM information_schema.columns
--   WHERE table_name = 'story_shots' AND column_name = 'render_model';
--   -- expect: render_model | text
