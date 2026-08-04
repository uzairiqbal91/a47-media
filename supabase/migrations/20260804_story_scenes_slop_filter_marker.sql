-- ENG-126 · `story_scenes.slop_filter` — the anti-slop filter's R17 re-entry marker and R19 change
-- record for the Story Studio seam.
--
-- APPLY TO PROD BY HAND (all `story_*` DDL is manual-run), AND APPLY IT BEFORE U8's code ships. This
-- is the ONE migration the anti-slop plan needs: every other seam already has a jsonb column to
-- write into (`runs.metadata` for the pipeline text, audio, carousel, storyboard and agent-video
-- seams; `podcast_episodes.script_json` and the reel row for two of the script seams). Story Studio
-- had none.
--
-- ─── Why the column, and why it is server-managed ───
--
-- R17: "It refuses to run on anything it has already filtered, proved by a filtered-at marker the
-- filter itself writes onto the persisted artifact at every seam." The marker is the mechanism at
-- all six seams — the structural Sources footnote is a text-seam-only additional check and cannot be
-- the proof, because five of the six seams never receive one.
--
-- The column is added to the `story_scenes` arm of `story_studio_block_client_writes` for the same
-- reason every other narration column is there: a client that can write it can forge a marker.
-- KTD6 is explicit that a forged marker's only effect is a SKIPPED filter pass — an accepted
-- degradation, not a trusted control — so this guard is defence in depth rather than the security
-- boundary. It costs nothing and it keeps the column's provenance honest.
--
-- ─── Run order, and the trap ───
--
-- The guard is `BEFORE UPDATE` ONLY, on all three existing bindings. Do NOT add an INSERT arm: the
-- storyboard route inserts scenes through the USER'S own RLS client and writes guarded columns as it
-- goes, so an INSERT arm would raise 42501 on every storyboard generation for every user. See the
-- TRAP comments in 20260725_extend_story_block_client_writes_ri_detach.sql.
--
-- `CREATE OR REPLACE FUNCTION` alone is enough — the three triggers
-- (`story_shots_protect`, `story_reference_assets_protect`, `story_scenes_protect`) already point at
-- this function by name. Do NOT drop and recreate them.
--
-- Idempotent: `ADD COLUMN IF NOT EXISTS` plus `CREATE OR REPLACE`. Re-running is safe and is the
-- intended way to apply it.

BEGIN;

ALTER TABLE public.story_scenes
  ADD COLUMN IF NOT EXISTS slop_filter jsonb;

COMMENT ON COLUMN public.story_scenes.slop_filter IS
  'ENG-126: the anti-slop filter''s R17 filtered-at marker (key `slop_filtered_at`) and R19 change record (key `slop_filter_record`). Server-managed. The record is ADVISORY telemetry and no gate, guard, or re-entry check may read it as evidence; the marker bounds our own re-entry only.';

-- Replace the guard body, adding `slop_filter` to the story_scenes arm. Everything else is
-- byte-identical to 20260725_extend_story_block_client_writes_ri_detach.sql — including the
-- `video_generation_id` carve-out, which must NOT be folded back into the story_shots OR-chain.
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
      -- it back in: that reintroduces the aborted-parent-DELETE bug 20260725 exists to fix.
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
        -- ENG-126: the anti-slop filtered-at marker + change record.
        OR NEW.slop_filter            IS DISTINCT FROM OLD.slop_filter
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

-- ─── APPLIED AND PROBED ON PROD, 2026-08-04 ───
--
-- Before applying, prod's `prosrc` was compared against 20260725's body: byte-identical, no drift,
-- so this CREATE OR REPLACE reverted nothing. After applying, every check below passed:
--
--   column_type              jsonb
--   guard_enumerates_marker  t
--   prior_arms_intact        t   (camera_move chain AND the is_ri_detach carve-out both present)
--   acl                      {postgres=X/postgres,service_role=X/postgres}   — no anon/authenticated
--   triggers                 story_shots_protect:19, story_reference_assets_protect:19,
--                            story_scenes_protect:19   (tgtype 19 = ROW | BEFORE | UPDATE — no INSERT arm)
--   103 existing scene rows, 0 carrying a marker (additive; no backfill)
--
-- The guard was then proved to BITE, in a DO block that always RAISEs and therefore always rolls
-- back: acting as the row's own owner with forged `authenticated` claims, an UPDATE writing
-- `slop_filter` raised `insufficient_privilege` (42501). A first attempt reported "not guarded" —
-- that was RLS filtering the row out so the trigger never fired at all, which is the shape of a
-- vacuous probe rather than a passing one. Re-run against a row the actor owns, it fires. Nothing
-- persisted: 0 rows carry the forged value.
--
-- ─── Verify (re-runnable) ───
--
-- 1. The column exists and is jsonb:
--
--    SELECT data_type FROM information_schema.columns
--     WHERE table_schema = 'public' AND table_name = 'story_scenes' AND column_name = 'slop_filter';
--    -- expect: jsonb
--
-- 2. The guard's body mentions it (probe `pg_proc`, do NOT trust an applied-claim):
--
--    SELECT prosrc LIKE '%slop_filter%' AS guards_marker
--      FROM pg_proc WHERE proname = 'story_studio_block_client_writes';
--    -- expect: t
--
-- 3. The three triggers still point at the same function and are still BEFORE UPDATE only:
--
--    SELECT tgname, tgtype FROM pg_trigger
--     WHERE tgfoid = 'public.story_studio_block_client_writes'::regproc AND NOT tgisinternal;
--    -- expect exactly three: story_shots_protect, story_reference_assets_protect, story_scenes_protect
--
-- 4. The ACL is service_role only:
--
--    SELECT proacl FROM pg_proc WHERE proname = 'story_studio_block_client_writes';
--    -- expect no anon/authenticated EXECUTE entry
