-- Rolls back 20261125_01_media_rows_server_written.sql (ENG-2374). Idempotent, no data change.
-- Reopens the hole: a signed-in person can again write every column of their own video and picture rows.
--
-- If only the refund guard is wrong, run just the two DROP TRIGGER lines and the DROP FUNCTION.
-- If only a user write is wrong, leave the triggers and restore that table's grant and policy.

BEGIN;

SET LOCAL lock_timeout = '3s';

DROP TRIGGER IF EXISTS ai_video_generations_refund_needs_charge_trg ON public.ai_video_generations;
DROP TRIGGER IF EXISTS ai_image_generations_refund_needs_charge_trg ON public.ai_image_generations;
DROP FUNCTION IF EXISTS public.media_refund_needs_recorded_charge();

GRANT INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.ai_video_generations TO anon, authenticated;
GRANT INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.ai_image_generations TO anon, authenticated;
-- The two column grants are redundant once the table grant is back; removing them restores the exact ACL.
REVOKE UPDATE (deleted_at, reference_image_url) ON TABLE public.ai_image_generations FROM authenticated;

DROP POLICY IF EXISTS "Users can insert own ai videos" ON public.ai_video_generations;
CREATE POLICY "Users can insert own ai videos" ON public.ai_video_generations
  FOR INSERT WITH CHECK ((auth.uid() = publisher_id));
DROP POLICY IF EXISTS "Users can update own ai videos" ON public.ai_video_generations;
CREATE POLICY "Users can update own ai videos" ON public.ai_video_generations
  FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));
DROP POLICY IF EXISTS "Users can insert own ai images" ON public.ai_image_generations;
CREATE POLICY "Users can insert own ai images" ON public.ai_image_generations
  FOR INSERT WITH CHECK ((auth.uid() = publisher_id));

COMMIT;
