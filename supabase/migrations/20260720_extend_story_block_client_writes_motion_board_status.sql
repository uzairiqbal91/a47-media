-- Story Studio · Add `story_shots.motion_board_status` to the server-managed column guard (#364).
--
-- HAND-APPLIED BY KEN in the Supabase SQL Editor (Story Studio convention — story_* DDL is never
-- applied via apply_migration/MCP). Verify against PROD, not the apply's success response: the
-- failure this guard family exists to document is a DDL statement that reports success and changes
-- nothing, indistinguishable from one that worked.
--
-- ─── What this closes ───
--
-- `motion_board_status` is the CAS-claim column on the motion-board generation flow: the server
-- flips it none→generating→ready to double-charge-guard the render's pose-guide generation. It was
-- the one shot-status column NOT covered by story_studio_block_client_writes (its predecessor
-- 20260716 added camera_move; 20260623 added the keyframe/video/end_keyframe/motion_board_url/path/
-- copyright_refined/narration_* clauses). `story_shots_update` RLS is `USING (auth.uid() =
-- publisher_id)` with no column restriction and `authenticated` holds table-level UPDATE, so before
-- this ran a signed-in user could PATCH any status into their OWN shot's motion_board_status over
-- direct PostgREST and forge the CAS claim (own-row tampering — RLS confines it to the actor's own
-- rows; not a cross-user leak, no billing impact on other tenants).
--
-- ─── Load-bearing co-change (must land in the SAME PR) ───
--
-- src/app/api/story-studio/shots/[id]/route.ts previously wrote `motion_board_status = 'none'` on a
-- board reset through the USER's RLS client (createClient()). Once this guard is live that write
-- raises 42501 → 500 on every prompt edit of a shot with a generated board. The route change moves
-- that write to the route's existing service-client board-reset block (which already nulls
-- motion_board_url/path). The guard and the route change are one atomic change; the prod probe MUST
-- exercise the real image_prompt-PATCH-on-a-ready-board path, not only INSERT + forged-UPDATE, or it
-- reports a working guard while prompt edits break for everyone.
--
-- ─── Two traps, both live. Read before editing. ───
--
-- TRAP 1 — this is a NEW file on purpose; do NOT fold the clause into an already-applied migration
-- (20260623 / 20260716). Editing an applied file is a silent no-op: the repo looks fixed, prod keeps
-- the gap, and migrations-fresh-replay.yml self-skips on a legacy-filename gate and reports SUCCESS.
--
-- TRAP 2 — BEFORE UPDATE only. Do NOT add an INSERT arm. The storyboard route inserts shots through
-- the user's RLS client, and motion_board_status defaults to 'none' at insert; on an INSERT there is
-- no OLD, so `NEW.motion_board_status IS DISTINCT FROM OLD.motion_board_status` is unconditionally
-- true and would 42501 every storyboard generation for every user. UPDATE-only breaks nothing: the
-- server writers (generate-shot-motion-board.ts, drain-queued-shots.ts, the motion-board route, and
-- now the shot-edit board reset) all run as service_role, which the guard exempts.
--
-- Replacing the function is sufficient — the existing story_shots / story_reference_assets /
-- story_scenes triggers already call it by name. Idempotent: re-running is safe.
--
-- Rollback: re-run 20260716_extend_story_block_client_writes_camera_move.sql (this same body minus the
-- motion_board_status clause). That reopens the gap; it does not return you to safety.
-- ============================================================

CREATE OR REPLACE FUNCTION public.story_studio_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project hardening convention).
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_TABLE_NAME = 'story_shots' THEN
      IF NEW.keyframe_url               IS DISTINCT FROM OLD.keyframe_url
        OR NEW.keyframe_storage_path     IS DISTINCT FROM OLD.keyframe_storage_path
        OR NEW.keyframe_status           IS DISTINCT FROM OLD.keyframe_status
        OR NEW.video_generation_id       IS DISTINCT FROM OLD.video_generation_id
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
        -- NEW (20260720, #364): the motion-board CAS-claim status. Server-managed like the
        -- generation outputs above — the board reset in shots/[id]/route.ts now writes it via the
        -- service client (was the user RLS client, which this clause would 42501).
        OR NEW.motion_board_status       IS DISTINCT FROM OLD.motion_board_status
        OR NEW.copyright_refined         IS DISTINCT FROM OLD.copyright_refined
        OR NEW.camera_move               IS DISTINCT FROM OLD.camera_move
      THEN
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

-- On this Supabase project `REVOKE … FROM PUBLIC` alone is insufficient — `ALTER DEFAULT PRIVILEGES`
-- re-grants anon/authenticated at CREATE time, and CREATE OR REPLACE re-runs that — so revoke them
-- explicitly every time the function is replaced, then re-grant service_role.
REVOKE EXECUTE ON FUNCTION public.story_studio_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.story_studio_block_client_writes() TO service_role;
