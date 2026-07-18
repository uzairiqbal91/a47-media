-- ============================================
-- Migrate podcast_episodes → runs + content_outputs + run_articles
-- Preserves all completed episode data for library visibility.
-- Old tables retained for 2-week rollback window.
-- Idempotent: skips already-migrated episodes.
-- ============================================

-- Step 1: Resolve the News Roundup Podcast format_spec_id
DO $$
DECLARE
  v_format_spec_id UUID;
  v_episode RECORD;
  v_run_id UUID;
  v_first_news_id UUID;
BEGIN
  SELECT id INTO v_format_spec_id
  FROM format_specs
  WHERE spec_name = 'News Roundup Podcast'
  LIMIT 1;

  IF v_format_spec_id IS NULL THEN
    RAISE NOTICE 'News Roundup Podcast format spec not found — skipping migration';
    RETURN;
  END IF;

  -- Step 2: Iterate completed podcast episodes and create runs + content_outputs
  -- Idempotency guard: skip episodes already migrated
  FOR v_episode IN
    SELECT pe.*
    FROM podcast_episodes pe
    WHERE pe.status = 'completed'
      AND pe.script_json IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM runs WHERE migrated_from_episode_id = pe.id
      )
  LOOP
    -- Find the first article for this episode (used as seed/news_id on runs)
    SELECT pea.news_id INTO v_first_news_id
    FROM podcast_episode_articles pea
    WHERE pea.episode_id = v_episode.id
    ORDER BY pea.display_order
    LIMIT 1;

    -- Insert run
    INSERT INTO runs (
      id,
      publisher_id,
      lens_version_id,
      format_spec_id,
      news_id,
      status,
      created_at,
      completed_at,
      migrated_from_episode_id
    ) VALUES (
      gen_random_uuid(),
      v_episode.publisher_id,
      v_episode.lens_version_id,
      v_format_spec_id,
      v_first_news_id,
      'completed',
      v_episode.created_at,
      COALESCE(v_episode.completed_at, v_episode.created_at),
      v_episode.id
    )
    RETURNING id INTO v_run_id;

    -- Insert content_output with the script + audio metadata
    INSERT INTO content_outputs (
      run_id,
      content,
      version_number,
      is_current,
      status,
      audio_file,
      created_at
    ) VALUES (
      v_run_id,
      v_episode.script_json,
      1,
      true,
      'final',
      CASE
        WHEN v_episode.storage_path IS NOT NULL THEN
          jsonb_build_object(
            'storage_path', v_episode.storage_path,
            'file_url', '',  -- will be re-signed on page load
            'voice_id', v_episode.host_voice,
            'guest_voice_id', v_episode.guest_voice,
            'provider', v_episode.tts_provider,
            'model', 'qwen3-tts-vd',
            'generated_at', COALESCE(v_episode.completed_at, v_episode.created_at),
            'total_segments', COALESCE(jsonb_array_length(v_episode.script_json->'script'->'segments'), 0),
            'news_id', v_first_news_id::text,
            'content_version', 1,
            'migrated', true
          )
        ELSE NULL
      END,
      v_episode.created_at
    );

    -- Migrate ALL episode articles → run_articles (including seed for canonical multi-article source)
    INSERT INTO run_articles (run_id, news_id, display_order, relevance_reason)
    SELECT
      v_run_id,
      pea.news_id,
      pea.display_order,
      'Migrated from podcast episode'
    FROM podcast_episode_articles pea
    WHERE pea.episode_id = v_episode.id
    ORDER BY pea.display_order;

    RAISE NOTICE 'Migrated episode % → run %', v_episode.id, v_run_id;
  END LOOP;
END $$;
