-- ============================================================
-- Story Studio — extend block_client_writes() to server-managed columns added
-- AFTER the original trigger: end-keyframe, motion board, the copyright flag
-- (story_shots) and narration (story_scenes). These are generation OUTPUTS /
-- integrity flags written only by the service-role API; a signed-in user must
-- not be able to forge them via the direct PostgREST path (e.g. fake a
-- narration_status='ready' with a bogus URL on their own row).
--
-- RLS already confines every write to the user's own rows, so this is
-- column-level defense-in-depth (own-row tampering), NOT a cross-user fix.
--
-- Deliberately NOT blocked: render_model (a user model choice, harmless to set
-- on one's own shot), the prompt columns and duration/transition/continuity
-- (user-editable), and story_projects.* (all user preferences / creation
-- choices — no server-computed column there, so no trigger branch is added).
--
-- Replacing the function is sufficient: the existing triggers on story_shots /
-- story_reference_assets / story_scenes already call it by name.
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor.
-- ============================================================

CREATE OR REPLACE FUNCTION public.story_studio_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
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
