-- STAGING BRANCH ONLY (tizwxetsanhgrwuzldim). Applied 2026-08-20. Do NOT run against production —
-- every object below already exists there; this file exists to record how staging caught up, and to
-- be a starting point if the branch is ever rebuilt.
--
-- The staging branch was created 2026-07-24 with `with_data: false` and then drifted, because this
-- repo hand-runs DDL. Measured drift on 2026-08-20, before this file:
--   * missing table   public.publish_refusals
--   * missing columns public.news.research_recency, public.brand_kits.watermark
--   * missing 8 functions (79 in production vs 72 here, extension-owned excluded)
--   * missing 2 TRIGGERS, and carrying 1 production had dropped
--
-- The trigger line is the one worth remembering. Comparing columns and functions showed the drift as
-- "one spare function name" — informational, easy to wave past. What actually mattered was that the
-- spare function was ATTACHED and firing on every `agent_tasks` insert, while two triggers
-- production runs were absent here. An attached trigger is behaviour, so `scripts/check-staging-drift.ts`
-- now compares triggers and gates on a difference in EITHER direction.
--
-- Verify parity after running (each pair must match production exactly):
--   select md5(string_agg(p.proname, ',' order by p.proname)), count(*)
--     from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--    where n.nspname='public'
--      and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e');
--   select md5(string_agg(c.relname||':'||t.tgname, ',' order by c.relname, t.tgname)), count(*)
--     from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
--    where not t.tgisinternal and n.nspname in ('public','agent_runtime');
-- Values at time of writing: functions bcdd144e1b4e686488c0770dc2b84ca8 / 79,
--                            triggers  c67e4f9a8c0b923de2edc770901a5394 / 48.

BEGIN;

-- ── 1. The missing table ────────────────────────────────────────────────────────────────────────
-- Verbatim from supabase/migrations/20260819_create_publish_refusals.sql; see that file for why the
-- posture is service-role-only with zero RLS policies.
CREATE TABLE IF NOT EXISTS public.publish_refusals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  surface           text NOT NULL,
  gate              text NOT NULL,
  reason            text,
  content_output_id uuid REFERENCES public.content_outputs(id) ON DELETE SET NULL,
  workspace_id      uuid,
  news_id           uuid,
  content_class     text
);
CREATE INDEX IF NOT EXISTS publish_refusals_created_at_idx
  ON public.publish_refusals (created_at DESC);
CREATE INDEX IF NOT EXISTS publish_refusals_news_created_idx
  ON public.publish_refusals (news_id, created_at DESC)
  WHERE news_id IS NOT NULL;
REVOKE ALL ON public.publish_refusals FROM PUBLIC;
REVOKE ALL ON public.publish_refusals FROM anon;
REVOKE ALL ON public.publish_refusals FROM authenticated;
GRANT ALL ON public.publish_refusals TO service_role;
ALTER TABLE public.publish_refusals ENABLE ROW LEVEL SECURITY;

-- ── 2. The missing columns ──────────────────────────────────────────────────────────────────────
ALTER TABLE public.news       ADD COLUMN IF NOT EXISTS research_recency jsonb;  -- ENG-335
ALTER TABLE public.brand_kits ADD COLUMN IF NOT EXISTS watermark        jsonb;  -- source-photo hero
ALTER TABLE public.agent_tasks ADD COLUMN IF NOT EXISTS origin_env      text;   -- this plan, U1

-- ── 3. The obsolete trigger production had already dropped ──────────────────────────────────────
-- Harmless in itself (it only blocks non-service-role writers, and every writer of `external_run_id`
-- is the service client or a SECURITY DEFINER RPC) — but staging exists to behave like production,
-- and a preview run that passes where production fails is worse than having no preview.
DROP TRIGGER IF EXISTS agent_tasks_block_external_run_id_writes_trg ON public.agent_tasks;
DROP FUNCTION IF EXISTS public.agent_tasks_block_external_run_id_writes();

-- ── 4. The two missing triggers ─────────────────────────────────────────────────────────────────
-- Their functions are part of step 5. Creating a function without attaching its trigger is exactly
-- the half-fix that made this drift invisible to a function-only comparison in the first place.
DROP TRIGGER IF EXISTS lenses_block_client_gate_writes_trg ON public.lenses;
CREATE TRIGGER lenses_block_client_gate_writes_trg
  BEFORE INSERT OR UPDATE ON public.lenses
  FOR EACH ROW EXECUTE FUNCTION lenses_block_client_gate_writes();

DROP TRIGGER IF EXISTS ai_video_generations_block_client_billing_writes_trg ON public.ai_video_generations;
CREATE TRIGGER ai_video_generations_block_client_billing_writes_trg
  BEFORE INSERT OR UPDATE ON public.ai_video_generations
  FOR EACH ROW EXECUTE FUNCTION ai_video_generations_block_client_billing_writes();

COMMIT;

-- ── 5. The eight functions ──────────────────────────────────────────────────────────────────────
--
-- NOT reproduced here, deliberately. Production is the definition of record and these are long
-- (settle_agent_task_cancellation and the two storyboard RPCs are 100+ lines each); a hand-copied
-- second copy in this file would rot the first time one of them changes, and a stale copy applied to
-- staging is worse drift than no copy at all. Re-derive them from production instead:
--
--   select pg_get_functiondef(p.oid)
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and p.proname in (
--        'ai_video_generations_block_client_billing_writes',
--        'edit_agent_video_scene',
--        'lenses_block_client_gate_writes',
--        'reorder_agent_video_scenes',
--        'replace_current_editorial_guideline_version',
--        'settle_agent_task_cancellation',
--        'touch_api_key_last_used',
--        'workspace_is_active'
--      );
--
-- then run the output against staging. `scripts/check-staging-drift.ts` names whichever set is
-- actually missing on the day you run it, which is the list to use rather than this one.

-- ── ROUND 2, applied the same day, after SUPABASE_STAGING_DB_URL was fixed and the checker could
--    finally run end to end. It found what the MCP-driven spot checks above had missed. ──
--
-- The five ai_video_generations billing columns are the important ones, and they are a lesson:
-- round 1 ported the trigger `ai_video_generations_block_client_billing_writes_trg` but NOT the
-- columns its function reads. A plpgsql trigger referencing a column that does not exist raises at
-- EXECUTION time, so every insert or update on that table in staging would have failed — porting a
-- guard without the columns it guards is worse than not porting it at all.
--
-- The checker had reported it as "informational" because AGENT_CRITICAL_TABLES did not list
-- ai_video_generations or lens_versions. Both now gate. A gate whose scope is too narrow reports a
-- real breakage as a footnote, which is the same failure as not checking.
ALTER TABLE public.ai_video_generations
  ADD COLUMN IF NOT EXISTS billing_input_tier          text,
  ADD COLUMN IF NOT EXISTS billing_policy_version      text,
  ADD COLUMN IF NOT EXISTS provider_total_tokens       bigint,
  ADD COLUMN IF NOT EXISTS usage_reconciled_at         timestamptz,
  ADD COLUMN IF NOT EXISTS usage_reconciliation_status text;

ALTER TABLE public.lens_versions
  ADD COLUMN IF NOT EXISTS client_confirmation_note             text,
  ADD COLUMN IF NOT EXISTS client_confirmation_recorded_by      uuid,
  ADD COLUMN IF NOT EXISTS client_confirmation_recorded_by_name text,
  ADD COLUMN IF NOT EXISTS client_confirmed_at                  timestamptz,
  ADD COLUMN IF NOT EXISTS client_confirmed_by_name             text;

ALTER TABLE public.story_scenes
  ADD COLUMN IF NOT EXISTS slop_filter jsonb;

CREATE OR REPLACE VIEW public.credits_with_user AS
  SELECT c.id, c.publisher_id, c.balance, c.created_at, c.updated_at, u.email,
    COALESCE(u.raw_user_meta_data ->> 'full_name'::text, u.raw_user_meta_data ->> 'name'::text, ''::text) AS name
   FROM credits c JOIN auth.users u ON u.id = c.publisher_id;

-- After this: `npm run staging:drift` reports 0 gating, 3 informational. The three are inert —
-- a one-off production backfill snapshot, and two stale agent_runtime tables staging alone carries.
