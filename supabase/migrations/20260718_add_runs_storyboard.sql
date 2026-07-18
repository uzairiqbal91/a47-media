-- Agent-native video (Phase 1b · U5) — the multi-scene storyboard column on `runs`.
--
-- APPLIED TO PROD 2026-07-18 — verified present via information_schema.columns on public.runs
-- (storyboard | jsonb | nullable). Hand-run DDL never lands in supabase_migrations.schema_migrations,
-- so this header is the record; probe information_schema, not this file, for what prod actually has.
--
-- WHY THIS EXISTS: the agent's multi-scene video persists its scene plan into `runs.storyboard`
-- (`.sections`) in the shape `get_video_assembly` / `reorder_video_scenes` (`src/lib/agent/agent-tools.ts`)
-- already parse (`section.duration/script/narration/caption`), so those two tools work UNMODIFIED
-- (plan KTD-2). Those tools SELECT `runs.storyboard` TODAY, but the column was never in the schema
-- baseline and no prior migration added it — verified absent against prod 2026-07-18
-- (`information_schema.columns` on `public.runs` ends at `metadata`/`conversation_id`). So this
-- migration is ALSO the fix that makes `get_video_assembly` / `reorder_video_scenes` stop 500ing on a
-- missing column. Hand-run DDL never lands in `supabase_migrations.schema_migrations`, which is why the
-- baseline lacked it; probe `information_schema`, not this file, for what prod actually has.
--
-- Additive + nullable: nothing wrote it before the U5 code, so applying it ahead of that code is safe.
-- Adding a column to an EXISTING table inherits that table's grants — no grant footer is needed, and
-- because it is not a new table the `ALTER DEFAULT PRIVILEGES` / TRUNCATE footgun does not apply.
-- Shape is owned by the application (`runs.storyboard.sections[]`), so no CHECK constraint is imposed.

ALTER TABLE public.runs
  ADD COLUMN IF NOT EXISTS storyboard jsonb;

-- Verify (expect one row: storyboard | jsonb | YES | <null>):
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='runs' AND column_name='storyboard';
