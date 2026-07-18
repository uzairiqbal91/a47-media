-- ============================================================
-- Atomic claim for social post uploads.
--
-- Prior to this, /api/social/post + /api/x/post did a two-step
-- check-then-set (isPostAlreadyInProgress + markPostUploading).
-- Two concurrent requests could both observe "not in progress"
-- and both proceed to publish, producing duplicate posts.
--
-- `try_claim_post_upload` does the state transition atomically
-- via INSERT ... ON CONFLICT DO UPDATE ... WHERE. It returns
-- true if the caller now owns the "uploading" slot, false if
-- another request already owns it (row status is already
-- 'uploading' or 'completed').
-- ============================================================

CREATE OR REPLACE FUNCTION try_claim_post_upload(
  p_publisher_id UUID,
  p_content_output_id UUID,
  p_platform TEXT,
  p_post_type TEXT DEFAULT NULL,
  p_payload JSONB DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
  v_affected INTEGER;
BEGIN
  INSERT INTO content_output_posts (
    publisher_id,
    content_output_id,
    platform,
    method,
    status,
    error_message,
    post_type,
    payload
  )
  VALUES (
    p_publisher_id,
    p_content_output_id,
    p_platform,
    'api',
    'uploading',
    NULL,
    p_post_type,
    p_payload
  )
  ON CONFLICT (content_output_id, platform) DO UPDATE
    SET status        = 'uploading',
        error_message = NULL,
        publisher_id  = EXCLUDED.publisher_id,
        method        = 'api',
        post_type     = COALESCE(EXCLUDED.post_type, content_output_posts.post_type),
        payload       = COALESCE(EXCLUDED.payload,   content_output_posts.payload)
    WHERE content_output_posts.status NOT IN ('uploading', 'completed');

  GET DIAGNOSTICS v_affected = ROW_COUNT;
  RETURN v_affected > 0;
END;
$$;

GRANT EXECUTE ON FUNCTION try_claim_post_upload TO service_role;
