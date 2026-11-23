-- ENG-2305 — only the server may put a video into a brand.
--
-- `ai_video_generations` lets a signed-in person update their own rows ("Users can update own ai
-- videos": auth.uid() = publisher_id). The billing guard trigger protects the billing columns but not
-- `client_workspace_id`, so a signed-in session could set any brand id on its own video. The video then
-- shows on that brand's Ads page, where the brand can post it.
--
-- Every app write of the column runs with the service role after the server has checked the brand
-- (start-brand-video / fileAdUnderBrand, my_brand fileVideos, the agent media bridge, the workspace
-- migration). This trigger refuses a signed-in (non-service) session that sets or changes it. Clearing
-- it stays allowed: that only takes the maker's own video back to their library.
--
-- Same rule as ENG-2202's ai_image_generations trigger (20261123_06). A separate trigger, so the
-- billing guard (ai_video_generations_block_client_billing_writes) is left untouched. Not billing.
-- Safe to apply before or after any code ships: no app code writes this column with a user session.

CREATE OR REPLACE FUNCTION public.ai_video_generations_block_client_workspace_writes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- The service role, and a direct database session (auth.role() is NULL, as in a migration), may set it.
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL
    AND NEW.client_workspace_id IS NOT NULL
  THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'The brand on an AI video is server-managed'
        USING ERRCODE = '42501';
    ELSIF NEW.client_workspace_id IS DISTINCT FROM OLD.client_workspace_id THEN
      RAISE EXCEPTION 'The brand on an AI video is server-managed'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_video_generations_block_client_workspace_writes_trg ON public.ai_video_generations;
CREATE TRIGGER ai_video_generations_block_client_workspace_writes_trg
  BEFORE INSERT OR UPDATE ON public.ai_video_generations
  FOR EACH ROW EXECUTE FUNCTION public.ai_video_generations_block_client_workspace_writes();

-- Verify (expect one row):
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid = 'public.ai_video_generations'::regclass
--     AND tgname = 'ai_video_generations_block_client_workspace_writes_trg';
