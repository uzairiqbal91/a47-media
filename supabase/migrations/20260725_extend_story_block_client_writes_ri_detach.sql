-- Story Studio · let the FK's ON DELETE SET NULL through `story_studio_block_client_writes`.
--
-- APPLY TO PROD BY HAND (all `story_*` DDL is manual-run). No code change ships with this, and no code
-- depends on it, so there is no run-order contract — apply it whenever. Idempotent
-- (`CREATE OR REPLACE FUNCTION` only), so re-running is safe and is the intended way to apply it.
--
-- ─── The bug ───
--
-- `story_shots.video_generation_id` is `REFERENCES ai_video_generations(id) ON DELETE SET NULL`, and it
-- is also in this guard's server-managed set (added by
-- 20260720_extend_story_block_client_writes_motion_board_status.sql). Those two facts are incompatible
-- as written: deleting an `ai_video_generations` row makes Postgres run the referential action as a
-- real `UPDATE ONLY public.story_shots SET video_generation_id = NULL`, which this BEFORE UPDATE
-- trigger sees like any other UPDATE and rejects with 42501 — aborting the parent DELETE.
--
-- `ai_video_generations` grants DELETE to `anon` and `authenticated` and carries a
-- `Users can delete own ai videos` policy (`auth.uid() = publisher_id`), so the path is reachable
-- straight over PostgREST. REPRODUCED ON PROD as a rolled-back block: picking a real generation with a
-- referencing shot and acting as its owner (forged claims + `SET LOCAL ROLE authenticated`),
-- `DELETE FROM ai_video_generations WHERE id = <own row>` failed with
-- `42501 column is server-managed`. 137 `story_shots` rows currently reference a generation, so this
-- is not a corner case waiting to be created.
--
-- The app's own delete route (`src/app/api/ai-videos/[id]/route.ts`) uses the service client, which
-- takes the exempt arm below — which is why nobody had hit it through the UI. The capability is still
-- granted, and it still fails.
--
-- Same defect, same fix, as `agent_conversations`/`agent_messages` in
-- 20260725_agent_conversations_archive.sql. Full writeup:
-- docs/solutions/database-issues/before-update-guard-rejected-its-own-fk-on-delete-set-null.md
--
-- ─── The fix, and why it is not a loosening ───
--
-- `video_generation_id` moves out of the big OR-chain into its own test carrying an `is_ri_detach`
-- carve-out: the NULL-ing is admitted ONLY when the referenced generation is already gone, which is
-- exactly the shape of the referential action (the RI trigger fires after the parent row is deleted).
-- A client cannot manufacture that state — to null the column it would first have to delete a
-- generation that still exists, and then the referential action would have nulled it anyway. So the
-- admitted set is precisely the writes that were going to happen regardless.
--
-- Forging a DIFFERENT, live generation id onto a shot — the actual threat — fails the
-- `NEW.video_generation_id IS NULL` half immediately and is still rejected.
--
-- Nothing else about the guard changes:
--   * Still BEFORE UPDATE only, on all three existing bindings (`story_shots_protect`,
--     `story_reference_assets_protect`, `story_scenes_protect`). An INSERT arm remains IMPOSSIBLE here,
--     not merely unnecessary: the storyboard route inserts shots through the user's own RLS client and
--     writes guarded columns as it goes, so an INSERT arm would raise 42501 on every storyboard
--     generation for every user. See that file's TRAP comments and the camera-move solution doc.
--   * `CREATE OR REPLACE FUNCTION` alone is enough — the three triggers already point at this function
--     by name, so replacing the body updates all three. Do NOT drop/recreate them.
--   * Only `video_generation_id` gets a carve-out. It is the ONLY guarded column on any `story_*` table
--     that carries an ON DELETE SET NULL foreign key (enumerated against prod's catalog — every other
--     guarded column here is text/enum/boolean with no FK), so a carve-out anywhere else would open a
--     hole for nothing.
--
-- ─── Scope: this is the last one ───
--
-- The full enumeration of "FK whose ON DELETE action is an UPDATE, on a table with a BEFORE UPDATE row
-- trigger that guards that column" was run against prod. After this migration the list is empty except
-- for one deliberate case:
--
--   * `client_workspaces.onboarded_by` → `auth.users` ON DELETE SET NULL, guarded by
--     `client_workspaces_block_client_writes`. Left as-is ON PURPOSE, and it is not the same risk:
--     `auth.users` is not exposed through PostgREST, so no client can delete a row there. GoTrue
--     deletes users as `supabase_auth_admin`, which carries no JWT claims, so `auth.role()` is NULL and
--     the escape hatch below admits the cascade. Already documented in
--     20260716_client_onboarding_status_block_writes.sql. If a self-serve "delete my account" path is
--     ever added under an authenticated session, that guard needs this same treatment.
--
-- Every other `SET NULL` FK in the schema either has no BEFORE UPDATE trigger on its table, or the
-- trigger there does not guard that column (checked function bodies, not just trigger presence):
-- `client_workspaces.am_user_id`/`.updated_by`, `runs.automation_id`/`.background_id`/`.presenter_id`,
-- `publishers.default_lens_id`, `compliance_pieces.current_approval_id`,
-- `compliance_workspace_approvers.granted_by`, `ai_avatar_generations.client_workspace_id`,
-- `video_voices.created_by`, `ai_video_generations.parent_video_id`, `brand_memory.source_document_id`,
-- `client_interviews.am_user_id`, `ugc_reels.avatar_generation_id`, `wordpress_connections.publisher_id`.

BEGIN;

CREATE OR REPLACE FUNCTION public.story_studio_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project convention).
SET search_path = public
AS $function$
DECLARE
  -- True when the OLD referent no longer exists, i.e. this UPDATE is the FK's ON DELETE SET NULL
  -- referential action rather than a client write. Only meaningful in the story_shots arm.
  is_ri_detach boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_TABLE_NAME = 'story_shots' THEN
      -- `video_generation_id` is deliberately ABSENT from this chain — it is checked separately below
      -- because it is the one guarded column here with an ON DELETE SET NULL foreign key. Do not fold
      -- it back in: that reintroduces the aborted-parent-DELETE bug this migration exists to fix.
      IF NEW.keyframe_url               IS DISTINCT FROM OLD.keyframe_url
        OR NEW.keyframe_storage_path     IS DISTINCT FROM OLD.keyframe_storage_path
        OR NEW.keyframe_status           IS DISTINCT FROM OLD.keyframe_status
        OR NEW.video_status              IS DISTINCT FROM OLD.video_status
        OR NEW.video_url                 IS DISTINCT FROM OLD.video_url
        OR NEW.video_storage_path        IS DISTINCT FROM OLD.video_storage_path
        OR NEW.stale                     IS DISTINCT FROM OLD.stale
        OR NEW.error_message             IS DISTINCT FROM OLD.error_message
        OR NEW.end_keyframe_url          IS DISTINCT FROM OLD.end_keyframe_url
        OR NEW.end_keyframe_storage_path IS DISTINCT FROM OLD.end_keyframe_storage_path
        OR NEW.end_keyframe_status       IS DISTINCT FROM OLD.end_keyframe_status
        OR NEW.motion_board_url          IS DISTINCT FROM OLD.motion_board_url
        OR NEW.motion_board_path         IS DISTINCT FROM OLD.motion_board_path
        OR NEW.motion_board_status       IS DISTINCT FROM OLD.motion_board_status
        OR NEW.copyright_refined         IS DISTINCT FROM OLD.copyright_refined
        OR NEW.camera_move               IS DISTINCT FROM OLD.camera_move
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;

      is_ri_detach := NOT EXISTS (
        SELECT 1 FROM public.ai_video_generations g WHERE g.id = OLD.video_generation_id
      );

      IF NEW.video_generation_id IS DISTINCT FROM OLD.video_generation_id
         AND NOT (NEW.video_generation_id IS NULL
                  AND OLD.video_generation_id IS NOT NULL
                  AND is_ri_detach) THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_TABLE_NAME = 'story_reference_assets' THEN
      IF NEW.image_url      IS DISTINCT FROM OLD.image_url
        OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
        OR NEW.status       IS DISTINCT FROM OLD.status
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_TABLE_NAME = 'story_scenes' THEN
      IF NEW.stale                   IS DISTINCT FROM OLD.stale
        OR NEW.narration_audio_url    IS DISTINCT FROM OLD.narration_audio_url
        OR NEW.narration_storage_path IS DISTINCT FROM OLD.narration_storage_path
        OR NEW.narration_status       IS DISTINCT FROM OLD.narration_status
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Re-assert the grant footer. A plain CREATE OR REPLACE of an EXISTING function preserves its ACL
-- (measured on PG17, PR #442), so this is belt-and-braces here — but it is load-bearing on a fresh
-- replay, where the function is CREATEd and this project's ALTER DEFAULT PRIVILEGES auto-grants
-- EXECUTE to anon/authenticated. Committed in the same transaction as the body so a fresh create
-- cannot leave a window where a client can call it.
REVOKE EXECUTE ON FUNCTION public.story_studio_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.story_studio_block_client_writes() TO service_role;

COMMIT;

-- ─── Verify (after applying) ───
--
-- 1. The carve-out is in the live body, and the three bindings still point at this function:
--    SELECT (position('is_ri_detach' in pg_get_functiondef(p.oid)) > 0) AS has_carveout
--      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--     WHERE n.nspname = 'public' AND p.proname = 'story_studio_block_client_writes';
--    -- expect: true
--    SELECT t.tgname, t.tgrelid::regclass FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
--     WHERE p.proname = 'story_studio_block_client_writes' AND NOT t.tgisinternal;
--    -- expect exactly three: story_shots_protect, story_reference_assets_protect, story_scenes_protect
--
-- 2. Still BEFORE UPDATE only (an INSERT arm would break every storyboard generation):
--    SELECT tgname, (tgtype & 4) <> 0 AS fires_on_insert FROM pg_trigger
--     WHERE tgrelid = 'public.story_shots'::regclass AND NOT tgisinternal;
--    -- expect fires_on_insert = false for story_shots_protect
--
-- 3. Grants:
--    SELECT grantee, privilege_type FROM information_schema.routine_privileges
--     WHERE routine_schema='public' AND routine_name='story_studio_block_client_writes';
--    -- expect: postgres and service_role only
--
-- 4. BOTH DIRECTIONS, as a rolled-back block. This MUST run under a forged `authenticated` claim set
--    plus `SET LOCAL ROLE authenticated`. Run as `postgres` (or any claim-less session) the guard's
--    `auth.role() IS NOT NULL` arm exempts the statement outright, so the DELETE succeeds whether or
--    not this fix is present — a false pass that certifies nothing.
--
--      BEGIN;
--        -- a real generation that a shot references, and its owner
--        SELECT g.id, g.publisher_id, s.id
--          FROM public.story_shots s
--          JOIN public.ai_video_generations g ON g.id = s.video_generation_id
--         WHERE g.publisher_id IS NOT NULL LIMIT 1;
--
--        SELECT set_config('request.jwt.claims','{"sub":"<publisher_id>","role":"authenticated"}', true);
--        SET LOCAL ROLE authenticated;
--
--        -- a. the referential action, which used to abort:
--        DELETE FROM public.ai_video_generations WHERE id = '<gen id>';
--        -- expect: SUCCEEDS (pre-fix: ERROR 42501 'column is server-managed')
--        --         and the shot's video_generation_id is now NULL
--
--        -- b. the threat, which must STILL be blocked. Use a LIVE generation id:
--        UPDATE public.story_shots SET video_generation_id = '<some other live gen id>'
--         WHERE id = '<shot id>';
--        -- expect: ERROR 42501 'column is server-managed'
--
--        -- c. not a blanket write block. `video_prompt` is an UNGUARDED column on this table —
--        --    pick one that exists, or the statement fails on the column name and certifies nothing:
--        UPDATE public.story_shots SET video_prompt = 'still writable' WHERE id = '<shot id>';
--        -- expect: SUCCEEDS, 1 row
--      ROLLBACK;
--
--    (b) is the assertion that matters. A verify pass that only checks (a) proves the guard was
--    loosened, not that it was loosened correctly.
--
--    APPLIED AND VERIFIED ON PROD 2026-07-25: (a) SUCCEEDS and the shot's video_generation_id is
--    NULL, (b) still 42501, (c) allowed (1 row). Steps 1-3 green: carve-out in the live body, the
--    three bindings intact at tgtype 19 (BEFORE UPDATE only, fires_on_insert = false), grants
--    postgres + service_role only.
