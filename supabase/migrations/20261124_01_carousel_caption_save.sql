-- ENG-2325 — a carousel's caption can be edited while its slides are being changed or painted.
-- Staging first.
--
-- `content_outputs.carousel_copy` is one JSON value holding the slides AND the caption. PostgREST can
-- only replace a whole JSON column, so a caption save and a slide write undid each other. Two functions,
-- each one atomic write on the locked row:
--
--   save_carousel_caption  changes only the caption (and its number check), over the caption the editor opened.
--   write_carousel_copy    a slide writer's whole copy, keeping the caption saved at that moment.
--
-- Not billing. No table, column or row is changed. Idempotent. Code that ships first falls back to
-- re-reading the caption before its write, and refuses a caption edit, until this is applied.

BEGIN;

-- An earlier draft of this file had no p_caption_check; two overloads would make the call ambiguous.
DROP FUNCTION IF EXISTS public.save_carousel_caption(uuid, uuid, text, text, boolean);

-- Returns {"outcome": saved | unchanged | stale | not_current | locked | unsupported | not_found | approval_open, "caption", "review_status"}.
-- A regulated piece: once it went to publishing its approved words are what posts (or is tried again), so it
-- is locked. While an approval is open on it (approved, queued), the caller voids that first (a signed
-- audit row this function cannot write) and calls again: the caption never changes under an approval.
-- p_back_to_review (a regulated client): an approved or queued piece returns to draft in the same write.
-- p_caption_check: the number check re-run on this caption, kept at number_check.caption_check with the
-- approval it found (reviewed_at). Only where the piece has a number check.
CREATE OR REPLACE FUNCTION public.save_carousel_caption(
  p_output_id uuid,
  p_workspace_id uuid,
  p_expected text,
  p_caption text,
  p_back_to_review boolean DEFAULT false,
  p_caption_check jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_row public.content_outputs%ROWTYPE;
  v_saved text;
  v_status text;
  v_copy jsonb;
  v_compliance text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  IF p_workspace_id IS NULL OR btrim(COALESCE(p_caption, '')) = '' THEN
    RAISE EXCEPTION 'a workspace and a caption are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
  FROM public.content_outputs
  WHERE id = p_output_id
    AND client_workspace_id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;

  v_saved := COALESCE(v_row.carousel_copy->>'caption', '');

  IF v_row.is_current IS FALSE THEN
    RETURN jsonb_build_object('outcome', 'not_current');
  END IF;

  -- Only where carousel_copy is the caption that posts (`extractCaption` reads these content keys
  -- first). A made video or a brand picture keeps its caption on content.text.
  IF jsonb_typeof(v_row.carousel_copy) IS DISTINCT FROM 'object'
     OR v_row.video_url IS NOT NULL
     OR (jsonb_typeof(v_row.content) = 'object'
         AND v_row.content ?| ARRAY['kind', 'text', 'linkedin_post', 'blog_post', 'content', 'body', 'full_text']) THEN
    RETURN jsonb_build_object('outcome', 'unsupported');
  END IF;

  -- Locked until commit: a publish cannot start, nor an approval land, between this read and the write.
  SELECT status INTO v_compliance
  FROM public.compliance_pieces
  WHERE content_output_id = p_output_id
  FOR SHARE;

  IF v_compliance IN ('publishing', 'publish_failed', 'partially_published', 'published', 'retracted') THEN
    RETURN jsonb_build_object('outcome', 'locked', 'caption', v_saved, 'review_status', v_row.review_status, 'compliance_status', v_compliance);
  END IF;

  IF v_row.review_status IN ('published', 'rejected')
     OR EXISTS (
       SELECT 1 FROM public.content_output_posts AS post
       WHERE post.content_output_id = p_output_id
         AND post.status IS DISTINCT FROM 'failed'
     ) THEN
    RETURN jsonb_build_object('outcome', 'locked', 'caption', v_saved, 'review_status', v_row.review_status);
  END IF;

  -- Before the stale check: a save that landed but whose answer was lost is sent again, and is saved.
  IF v_saved = p_caption THEN
    RETURN jsonb_build_object('outcome', 'unchanged', 'caption', v_saved, 'review_status', v_row.review_status);
  END IF;

  IF btrim(v_saved, E' \t\r\n') <> btrim(COALESCE(p_expected, ''), E' \t\r\n') THEN
    RETURN jsonb_build_object('outcome', 'stale', 'caption', v_saved);
  END IF;

  IF v_compliance IS NOT NULL AND v_compliance NOT IN ('draft', 'not_regulated', 'legacy_exempt') THEN
    RETURN jsonb_build_object('outcome', 'approval_open', 'caption', v_saved, 'compliance_status', v_compliance);
  END IF;

  v_status := CASE
    WHEN p_back_to_review AND v_row.review_status IN ('approved', 'pending_review') THEN 'draft'
    ELSE v_row.review_status
  END;

  v_copy := jsonb_set(v_row.carousel_copy, '{caption}', to_jsonb(p_caption), true);
  IF jsonb_typeof(v_copy->'number_check') = 'object' THEN
    v_copy := CASE
      WHEN jsonb_typeof(p_caption_check) = 'object' THEN
        jsonb_set(v_copy, '{number_check,caption_check}', p_caption_check || jsonb_build_object('reviewed_at', v_row.reviewed_at), true)
      ELSE v_copy #- '{number_check,caption_check}'
    END;
  END IF;

  UPDATE public.content_outputs
  SET carousel_copy = v_copy,
      review_status = v_status
  WHERE id = p_output_id;

  RETURN jsonb_build_object('outcome', 'saved', 'caption', p_caption, 'review_status', v_status);
END;
$$;

REVOKE ALL ON FUNCTION public.save_carousel_caption(uuid, uuid, text, text, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_carousel_caption(uuid, uuid, text, text, boolean, jsonb) TO service_role;

-- A writer's whole carousel_copy. The caption saved NOW stays, whatever the writer read earlier, and so
-- does its number check (number_check.caption_check).
-- p_caption_from set (the compliance gate, which adds a disclaimer to the caption): the writer's own
-- caption is written, and only while the saved caption is still the one it started from.
-- Returns false when nothing was written.
CREATE OR REPLACE FUNCTION public.write_carousel_copy(
  p_output_id uuid,
  p_copy jsonb,
  p_workspace_id uuid DEFAULT NULL,
  p_image_urls jsonb DEFAULT NULL,
  p_caption_from text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_copy) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'carousel copy must be an object' USING ERRCODE = '22023';
  END IF;

  -- One statement: under READ COMMITTED a concurrent save is waited for, and this row is read again.
  UPDATE public.content_outputs
  SET carousel_copy = CASE
        WHEN jsonb_typeof(carousel_copy) IS DISTINCT FROM 'object' THEN p_copy
        ELSE
          CASE
            WHEN jsonb_typeof(p_copy->'number_check') IS DISTINCT FROM 'object' THEN p_copy
            WHEN carousel_copy #> '{number_check,caption_check}' IS NULL THEN p_copy #- '{number_check,caption_check}'
            ELSE jsonb_set(p_copy, '{number_check,caption_check}', carousel_copy #> '{number_check,caption_check}', true)
          END
          || CASE
            WHEN p_caption_from IS NULL AND carousel_copy ? 'caption' THEN jsonb_build_object('caption', carousel_copy->'caption')
            ELSE '{}'::jsonb
          END
      END,
      generated_image_urls = CASE WHEN jsonb_typeof(p_image_urls) = 'array' THEN p_image_urls ELSE generated_image_urls END
  WHERE id = p_output_id
    AND (p_workspace_id IS NULL OR client_workspace_id = p_workspace_id)
    AND (p_caption_from IS NULL OR COALESCE(carousel_copy->>'caption', '') = p_caption_from);

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.write_carousel_copy(uuid, jsonb, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.write_carousel_copy(uuid, jsonb, uuid, jsonb, text) TO service_role;

COMMIT;

-- Verify (expect two rows, each with service_role=X and no anon/authenticated/public):
--   SELECT proname, proacl FROM pg_proc WHERE proname IN ('save_carousel_caption', 'write_carousel_copy');
