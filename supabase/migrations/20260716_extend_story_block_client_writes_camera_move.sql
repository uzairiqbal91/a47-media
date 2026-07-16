-- Story Studio · Add `story_shots.camera_move` to the server-managed column guard.
--
-- ⚠ NOT YET APPLIED — Ken runs this by hand in the Supabase SQL Editor (Story Studio
-- convention: story_* DDL is never applied via apply_migration/MCP). Until it runs, prod
-- keeps the gap this file closes. Do not mark it applied here without probing prod first;
-- a migration file in the repo and a migration applied to prod are separate facts.
--
-- Verify AFTER running (assert the guard, don't trust the apply's success response):
--   SELECT pg_get_functiondef(oid) LIKE '%camera_move%' AS covered
--     FROM pg_proc WHERE proname = 'story_studio_block_client_writes';
--   -- expect: covered = t
--
-- ─── What this closes ───
--
-- `camera_move` (20260708) is a generation OUTPUT: the storyboard route decides the move
-- from the beat's emotion (decideCameraMove) and persists the LLM's echo only after
-- bounding it to that beat's allowed set. No route lets a client set it — `patchSchema`
-- in src/app/api/story-studio/shots/[id]/route.ts has no `cameraMove` field. But
-- `story_shots_update` RLS is `USING (auth.uid() = publisher_id)` with no column
-- restriction and `authenticated` holds table-level UPDATE, so today a signed-in user can
-- PATCH any string into their own shot's camera_move over direct PostgREST, bypassing that
-- validation entirely. RLS confines it to the actor's own rows — this is own-row tampering
-- defence, not a cross-user fix — and impact today is low (the sole consumer,
-- generate-shot-motion-board.ts, reads it through cameraPhrase()'s strict CAMERA_VOCAB
-- lookup, so an unrecognised string degrades to "omit the camera line" rather than
-- injecting prompt text). It is the deferred Phase 4 (submit-shot-render reading
-- camera_move) that would make a forged value load-bearing. Closing it now is cheap;
-- the plan (docs/plans/2026-07-08-001-…) scoped it in and it shipped without it.
--
-- ─── Two traps, both live. Read before editing. ───
--
-- TRAP 1 — this is a NEW file on purpose; do NOT fold the clause into
-- `20260623_extend_story_block_client_writes.sql` as the plan instructs.
-- That file IS APPLIED in prod, despite CLAUDE.md's "Fix SQL ready but unapplied" line
-- (which is stale and was corrected in the same change as this file). Verified two ways:
-- prod's `pg_get_functiondef` carries the end_keyframe_*/motion_board_*/copyright_refined/
-- narration_* clauses that only 20260623 adds, and the prod pg_dump baseline
-- (supabase/baseline/0001_public_schema.sql, dumped 2026-07-14) shows the same. Editing an
-- applied file is a silent no-op: the repo looks fixed, prod keeps the gap, and CI cannot
-- catch it — migrations-fresh-replay.yml self-skips on a legacy-filename gate and reports
-- SUCCESS. During review of PR #355, five separate reviewers independently proposed that
-- edit on the strength of the stale CLAUDE.md line. That is what a stale doc costs.
--
-- TRAP 2 — this guard is BEFORE UPDATE only. Do NOT "complete" it with an INSERT arm by
-- copying the `BEFORE INSERT OR UPDATE` shape of the sibling
-- `20260716_client_onboarding_status_block_writes.sql`. Its own learning doc
-- (docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md)
-- says to re-derive verb scope per table rather than copy the shape, and here the answer is
-- different: the storyboard route inserts shots through the USER's RLS client
-- (`createClient()` at storyboard/route.ts:57, insert at :266) and that insert WRITES
-- camera_move. On an INSERT there is no OLD, so `NEW.camera_move IS DISTINCT FROM
-- OLD.camera_move` is unconditionally true and would raise 42501 on EVERY storyboard
-- generation, for every user. UPDATE-only breaks nothing: no code path updates camera_move
-- (verified — the only two references are that insert and a SELECT in
-- generate-shot-motion-board.ts). The story tables have no reachable-by-strangers INSERT,
-- which is why the whole story_studio guard family is BEFORE UPDATE only.
--
-- If camera_move ever needs to be user-editable, use the pattern already in this codebase:
-- request it via PATCH and execute the write with the service client, exactly as
-- `approveKeyframe` does for the trigger-protected keyframe_status.
--
-- Replacing the function is sufficient — the existing story_shots / story_reference_assets
-- / story_scenes triggers already call it by name, so no trigger is created or dropped
-- here. Idempotent: re-running is safe and is the intended way to apply it.
--
-- Rollback: re-run 20260623_extend_story_block_client_writes.sql, which is this same body
-- minus the camera_move clause. (That reopens the gap; it does not return you to safety.)
-- ============================================================

CREATE OR REPLACE FUNCTION public.story_studio_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project hardening convention —
-- see 20260512_harden_helper_functions_search_path.sql), carried forward from 20260623.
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
        OR NEW.copyright_refined         IS DISTINCT FROM OLD.copyright_refined
        -- NEW (20260716): the emotion-decided camera move. Server-managed like the
        -- generation outputs above — NOT user-editable like transition/duration/prompts,
        -- which stay deliberately unblocked (see 20260623's header).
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

-- Trigger functions are invoked internally by Postgres and never need an EXECUTE grant for
-- non-service-role principals. On this Supabase project `REVOKE … FROM PUBLIC` alone is
-- insufficient — `ALTER DEFAULT PRIVILEGES` re-grants anon/authenticated at CREATE time, and
-- CREATE OR REPLACE re-runs that — so revoke them explicitly, every time the function is
-- replaced. (docs/solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md)
REVOKE EXECUTE ON FUNCTION public.story_studio_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.story_studio_block_client_writes() TO service_role;
