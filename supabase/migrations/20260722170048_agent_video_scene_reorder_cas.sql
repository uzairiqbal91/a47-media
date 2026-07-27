BEGIN;

-- Stable scene identity and a monotonic assembly version are part of the persisted storyboard.
-- Preserve an existing scene_id (or legacy id); repair only missing IDs and later duplicates.
WITH normalized AS (
  SELECT
    r.id,
    jsonb_set(
      jsonb_set(
        r.storyboard,
        '{sections}',
        COALESCE((
          SELECT jsonb_agg(
            item.scene || jsonb_build_object(
              'scene_id',
              CASE
                WHEN item.candidate_id IS NULL OR item.occurrence > 1
                  THEN gen_random_uuid()::text
                ELSE item.candidate_id
              END
            )
            ORDER BY item.ordinality
          )
          FROM (
            SELECT
              source.scene,
              source.ordinality,
              source.candidate_id,
              row_number() OVER (
                PARTITION BY source.candidate_id
                ORDER BY source.ordinality
              ) AS occurrence
            FROM (
              SELECT
                scene,
                ordinality,
                CASE
                  WHEN btrim(scene->>'scene_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                    THEN lower(btrim(scene->>'scene_id'))
                  WHEN btrim(scene->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                    THEN lower(btrim(scene->>'id'))
                  ELSE NULL
                END AS candidate_id
              FROM jsonb_array_elements(r.storyboard->'sections') WITH ORDINALITY AS e(scene, ordinality)
            ) source
          ) item
        ), '[]'::jsonb),
        true
      ),
      '{assembly_version}',
      CASE
        WHEN (r.storyboard->>'assembly_version') ~ '^[1-9][0-9]*$' THEN
          CASE
            WHEN (r.storyboard->>'assembly_version')::numeric <= 2147483647
              THEN to_jsonb((r.storyboard->>'assembly_version')::integer)
            ELSE '1'::jsonb
          END
        ELSE '1'::jsonb
      END,
      true
    ) AS storyboard
  FROM public.runs r
  WHERE jsonb_typeof(r.storyboard) = 'object'
    AND EXISTS (
      SELECT 1 FROM public.content_outputs co
      WHERE co.run_id = r.id AND co.is_current = true
        AND co.content->>'kind' = 'agent_video_storyboard'
    )
    AND jsonb_typeof(r.storyboard->'sections') = 'array'
    AND (
      NOT COALESCE(
        CASE
          WHEN jsonb_typeof(r.storyboard->'assembly_version') = 'number' THEN
            CASE
              WHEN (r.storyboard->>'assembly_version') ~ '^[1-9][0-9]*$'
                THEN (r.storyboard->>'assembly_version')::numeric <= 2147483647
              ELSE false
            END
          ELSE false
        END,
        false
      )
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(r.storyboard->'sections') scene
        WHERE NOT COALESCE(
          btrim(scene->>'scene_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND scene->>'scene_id' = lower(btrim(scene->>'scene_id')),
          false
        )
      )
      OR EXISTS (
        SELECT 1 FROM (
          SELECT CASE
            WHEN btrim(scene->>'scene_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
              THEN lower(btrim(scene->>'scene_id'))
            WHEN btrim(scene->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
              THEN lower(btrim(scene->>'id'))
            ELSE NULL
          END AS canonical_id
          FROM jsonb_array_elements(r.storyboard->'sections') scene
        ) normalized_scene
        WHERE canonical_id IS NOT NULL
        GROUP BY canonical_id
        HAVING count(*) > 1
      )
    )
)
UPDATE public.runs r
SET storyboard = normalized.storyboard
FROM normalized
WHERE r.id = normalized.id;

WITH normalized AS (
  SELECT
    r.id,
    jsonb_set(
      jsonb_set(
        r.storyboard,
        '{graphic_structure,sections}',
        COALESCE((
          SELECT jsonb_agg(
            item.scene || jsonb_build_object(
              'scene_id',
              CASE
                WHEN item.candidate_id IS NULL OR item.occurrence > 1
                  THEN gen_random_uuid()::text
                ELSE item.candidate_id
              END
            )
            ORDER BY item.ordinality
          )
          FROM (
            SELECT
              source.scene,
              source.ordinality,
              source.candidate_id,
              row_number() OVER (
                PARTITION BY source.candidate_id
                ORDER BY source.ordinality
              ) AS occurrence
            FROM (
              SELECT
                scene,
                ordinality,
                CASE
                  WHEN btrim(scene->>'scene_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                    THEN lower(btrim(scene->>'scene_id'))
                  WHEN btrim(scene->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                    THEN lower(btrim(scene->>'id'))
                  ELSE NULL
                END AS candidate_id
              FROM jsonb_array_elements(r.storyboard->'graphic_structure'->'sections')
                WITH ORDINALITY AS e(scene, ordinality)
            ) source
          ) item
        ), '[]'::jsonb),
        true
      ),
      '{assembly_version}',
      CASE
        WHEN (r.storyboard->>'assembly_version') ~ '^[1-9][0-9]*$' THEN
          CASE
            WHEN (r.storyboard->>'assembly_version')::numeric <= 2147483647
              THEN to_jsonb((r.storyboard->>'assembly_version')::integer)
            ELSE '1'::jsonb
          END
        ELSE '1'::jsonb
      END,
      true
    ) AS storyboard
  FROM public.runs r
  WHERE jsonb_typeof(r.storyboard) = 'object'
    AND EXISTS (
      SELECT 1 FROM public.content_outputs co
      WHERE co.run_id = r.id AND co.is_current = true
        AND co.content->>'kind' = 'agent_video_storyboard'
    )
    AND jsonb_typeof(r.storyboard->'sections') IS DISTINCT FROM 'array'
    AND jsonb_typeof(r.storyboard->'graphic_structure'->'sections') = 'array'
    AND (
      NOT COALESCE(
        CASE
          WHEN jsonb_typeof(r.storyboard->'assembly_version') = 'number' THEN
            CASE
              WHEN (r.storyboard->>'assembly_version') ~ '^[1-9][0-9]*$'
                THEN (r.storyboard->>'assembly_version')::numeric <= 2147483647
              ELSE false
            END
          ELSE false
        END,
        false
      )
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(r.storyboard->'graphic_structure'->'sections') scene
        WHERE NOT COALESCE(
          btrim(scene->>'scene_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND scene->>'scene_id' = lower(btrim(scene->>'scene_id')),
          false
        )
      )
      OR EXISTS (
        SELECT 1 FROM (
          SELECT CASE
            WHEN btrim(scene->>'scene_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
              THEN lower(btrim(scene->>'scene_id'))
            WHEN btrim(scene->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
              THEN lower(btrim(scene->>'id'))
            ELSE NULL
          END AS canonical_id
          FROM jsonb_array_elements(r.storyboard->'graphic_structure'->'sections') scene
        ) normalized_scene
        WHERE canonical_id IS NOT NULL
        GROUP BY canonical_id
        HAVING count(*) > 1
      )
    )
)
UPDATE public.runs r
SET storyboard = normalized.storyboard
FROM normalized
WHERE r.id = normalized.id;

CREATE OR REPLACE FUNCTION public.reorder_agent_video_scenes(
  p_assembly_id uuid,
  p_workspace_id uuid,
  p_expected_version integer,
  p_ordered_scene_ids text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_run_id uuid;
  v_review_status text;
  v_video_status text;
  v_content_kind text;
  v_storyboard jsonb;
  v_sections jsonb;
  v_current_version integer;
  v_scene_ids text[];
  v_reordered jsonb;
  v_is_modern boolean;
BEGIN
  IF p_assembly_id IS NULL OR p_workspace_id IS NULL THEN
    RAISE EXCEPTION 'assemblyId and workspaceId are required' USING ERRCODE = '22023';
  END IF;
  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'expectedVersion must be a positive integer' USING ERRCODE = '22023';
  END IF;
  IF p_ordered_scene_ids IS NULL OR cardinality(p_ordered_scene_ids) = 0
     OR array_position(p_ordered_scene_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'orderedSceneIds must be a non-empty array of scene IDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(p_ordered_scene_ids) scene_id
    WHERE scene_id <> btrim(scene_id)
       OR scene_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ) THEN
    RAISE EXCEPTION 'orderedSceneIds must contain canonical UUIDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(p_ordered_scene_ids) scene_id
    GROUP BY scene_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'orderedSceneIds must contain unique scene IDs' USING ERRCODE = '22023';
  END IF;

  -- Lock the assembly row before the run row. Review/approval changes and concurrent reorders now
  -- serialize on this exact content output rather than racing an application read-then-write.
  SELECT co.run_id, co.review_status, co.video_status, co.content->>'kind'
    INTO v_run_id, v_review_status, v_video_status, v_content_kind
    FROM public.content_outputs co
   WHERE co.id = p_assembly_id
     AND co.client_workspace_id = p_workspace_id
     AND co.is_current = true
   FOR UPDATE;

  IF v_run_id IS NULL THEN
    RAISE EXCEPTION 'Video content output not found in this workspace' USING ERRCODE = 'P0002';
  END IF;
  IF v_review_status IS NULL OR v_review_status NOT IN ('draft', 'pending_review') THEN
    RAISE EXCEPTION 'This storyboard is not in an editable review state; scene order is locked.'
      USING ERRCODE = '55000';
  END IF;
  IF v_video_status IS DISTINCT FROM 'storyboarding' THEN
    RAISE EXCEPTION 'This storyboard is not in the storyboarding state; scene order is locked.'
      USING ERRCODE = '55000';
  END IF;
  IF v_content_kind IS DISTINCT FROM 'agent_video_storyboard' THEN
    RAISE EXCEPTION 'This content output is not an agent video storyboard.'
      USING ERRCODE = '55000';
  END IF;

  SELECT r.storyboard INTO v_storyboard
    FROM public.runs r
   WHERE r.id = v_run_id
   FOR UPDATE;

  IF jsonb_typeof(v_storyboard) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'No storyboard data found' USING ERRCODE = 'P0002';
  END IF;
  IF (v_storyboard->>'assembly_version') !~ '^[1-9][0-9]*$' THEN
    RAISE EXCEPTION 'Storyboard has no valid assembly version' USING ERRCODE = '55000';
  END IF;
  v_current_version := (v_storyboard->>'assembly_version')::integer;
  IF v_current_version <> p_expected_version THEN
    RAISE EXCEPTION 'stale assembly version: expected %, current %',
      p_expected_version, v_current_version USING ERRCODE = '40001';
  END IF;

  v_is_modern := jsonb_typeof(v_storyboard->'sections') = 'array';
  v_sections := CASE
    WHEN v_is_modern THEN v_storyboard->'sections'
    ELSE v_storyboard->'graphic_structure'->'sections'
  END;
  IF jsonb_typeof(v_sections) IS DISTINCT FROM 'array' OR jsonb_array_length(v_sections) = 0 THEN
    RAISE EXCEPTION 'Storyboard has no scenes' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(scene->>'scene_id' ORDER BY ordinality)
    INTO v_scene_ids
    FROM jsonb_array_elements(v_sections) WITH ORDINALITY AS e(scene, ordinality);
  IF array_position(v_scene_ids, NULL) IS NOT NULL OR EXISTS (
    SELECT 1 FROM unnest(v_scene_ids) scene_id
    WHERE scene_id <> btrim(scene_id)
       OR scene_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ) THEN
    RAISE EXCEPTION 'Storyboard contains a scene without a stable scene ID' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(v_scene_ids) scene_id
    GROUP BY scene_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Storyboard contains duplicate stable scene IDs' USING ERRCODE = '55000';
  END IF;
  IF cardinality(v_scene_ids) <> cardinality(p_ordered_scene_ids)
     OR NOT (v_scene_ids @> p_ordered_scene_ids AND p_ordered_scene_ids @> v_scene_ids) THEN
    RAISE EXCEPTION 'orderedSceneIds must contain every existing scene ID exactly once'
      USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(scene ORDER BY array_position(p_ordered_scene_ids, scene->>'scene_id'))
    INTO v_reordered
    FROM jsonb_array_elements(v_sections) scene;

  v_storyboard := jsonb_set(
    v_storyboard,
    CASE WHEN v_is_modern THEN '{sections}'::text[] ELSE '{graphic_structure,sections}'::text[] END,
    v_reordered,
    false
  );
  v_storyboard := jsonb_set(
    v_storyboard,
    '{assembly_version}',
    to_jsonb(v_current_version + 1),
    true
  );

  UPDATE public.runs SET storyboard = v_storyboard WHERE id = v_run_id;

  RETURN jsonb_build_object(
    'assemblyId', p_assembly_id,
    'previousVersion', v_current_version,
    'version', v_current_version + 1,
    'orderedSceneIds', to_jsonb(p_ordered_scene_ids)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.edit_agent_video_scene(
  p_assembly_id uuid,
  p_workspace_id uuid,
  p_expected_version integer,
  p_scene_id text,
  p_narration text,
  p_image_prompt text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_run_id uuid;
  v_review_status text;
  v_video_status text;
  v_content_kind text;
  v_storyboard jsonb;
  v_sections jsonb;
  v_current_version integer;
  v_scene_ids text[];
  v_updated_sections jsonb;
  v_updated_scene jsonb;
  v_is_modern boolean;
BEGIN
  IF p_assembly_id IS NULL OR p_workspace_id IS NULL THEN
    RAISE EXCEPTION 'assemblyId and workspaceId are required' USING ERRCODE = '22023';
  END IF;
  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'expectedVersion must be a positive integer' USING ERRCODE = '22023';
  END IF;
  IF p_scene_id IS NULL OR p_scene_id <> btrim(p_scene_id)
     OR p_scene_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'sceneId is required and must be 500 characters or fewer'
      USING ERRCODE = '22023';
  END IF;
  IF p_narration IS NULL AND p_image_prompt IS NULL THEN
    RAISE EXCEPTION 'provide narration and/or image_prompt' USING ERRCODE = '22023';
  END IF;
  IF p_narration IS NOT NULL AND char_length(p_narration) > 600 THEN
    RAISE EXCEPTION 'narration must be 600 characters or fewer' USING ERRCODE = '22023';
  END IF;
  IF p_image_prompt IS NOT NULL
     AND (btrim(p_image_prompt) = '' OR char_length(p_image_prompt) > 950) THEN
    RAISE EXCEPTION 'image_prompt must be non-empty and 950 characters or fewer'
      USING ERRCODE = '22023';
  END IF;

  SELECT co.run_id, co.review_status, co.video_status, co.content->>'kind'
    INTO v_run_id, v_review_status, v_video_status, v_content_kind
    FROM public.content_outputs co
   WHERE co.id = p_assembly_id
     AND co.client_workspace_id = p_workspace_id
     AND co.is_current = true
   FOR UPDATE;

  IF v_run_id IS NULL THEN
    RAISE EXCEPTION 'Video content output not found in this workspace' USING ERRCODE = 'P0002';
  END IF;
  IF v_review_status IS NULL OR v_review_status NOT IN ('draft', 'pending_review') THEN
    RAISE EXCEPTION 'This storyboard is not in an editable review state; scene edits are locked.'
      USING ERRCODE = '55000';
  END IF;
  IF v_video_status IS DISTINCT FROM 'storyboarding' THEN
    RAISE EXCEPTION 'This storyboard is not in the storyboarding state; scene edits are locked.'
      USING ERRCODE = '55000';
  END IF;
  IF v_content_kind IS DISTINCT FROM 'agent_video_storyboard' THEN
    RAISE EXCEPTION 'This content output is not an agent video storyboard.'
      USING ERRCODE = '55000';
  END IF;

  SELECT r.storyboard INTO v_storyboard
    FROM public.runs r
   WHERE r.id = v_run_id
   FOR UPDATE;

  IF jsonb_typeof(v_storyboard) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'No storyboard data found' USING ERRCODE = 'P0002';
  END IF;
  IF (v_storyboard->>'assembly_version') !~ '^[1-9][0-9]*$' THEN
    RAISE EXCEPTION 'Storyboard has no valid assembly version' USING ERRCODE = '55000';
  END IF;
  v_current_version := (v_storyboard->>'assembly_version')::integer;
  IF v_current_version <> p_expected_version THEN
    RAISE EXCEPTION 'stale assembly version: expected %, current %',
      p_expected_version, v_current_version USING ERRCODE = '40001';
  END IF;

  v_is_modern := jsonb_typeof(v_storyboard->'sections') = 'array';
  v_sections := CASE
    WHEN v_is_modern THEN v_storyboard->'sections'
    ELSE v_storyboard->'graphic_structure'->'sections'
  END;
  IF jsonb_typeof(v_sections) IS DISTINCT FROM 'array' OR jsonb_array_length(v_sections) = 0 THEN
    RAISE EXCEPTION 'Storyboard has no scenes' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(scene->>'scene_id' ORDER BY ordinality)
    INTO v_scene_ids
    FROM jsonb_array_elements(v_sections) WITH ORDINALITY AS e(scene, ordinality);
  IF array_position(v_scene_ids, NULL) IS NOT NULL OR EXISTS (
    SELECT 1 FROM unnest(v_scene_ids) scene_id
    WHERE scene_id <> btrim(scene_id)
       OR scene_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ) THEN
    RAISE EXCEPTION 'Storyboard contains a scene without a stable scene ID' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(v_scene_ids) scene_id
    GROUP BY scene_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Storyboard contains duplicate stable scene IDs' USING ERRCODE = '55000';
  END IF;
  IF NOT p_scene_id = ANY(v_scene_ids) THEN
    RAISE EXCEPTION 'Scene not found in this assembly' USING ERRCODE = 'P0002';
  END IF;

  SELECT jsonb_agg(
      CASE
        WHEN scene->>'scene_id' = p_scene_id THEN
          scene
          || CASE WHEN p_narration IS NULL THEN '{}'::jsonb
                  ELSE jsonb_build_object('narration', p_narration) END
          || CASE WHEN p_image_prompt IS NULL THEN '{}'::jsonb
                  ELSE jsonb_build_object('image_prompt', btrim(p_image_prompt)) END
        ELSE scene
      END
      ORDER BY ordinality
    )
    INTO v_updated_sections
    FROM jsonb_array_elements(v_sections) WITH ORDINALITY AS e(scene, ordinality);

  v_storyboard := jsonb_set(
    v_storyboard,
    CASE WHEN v_is_modern THEN '{sections}'::text[] ELSE '{graphic_structure,sections}'::text[] END,
    v_updated_sections,
    false
  );
  v_storyboard := jsonb_set(
    v_storyboard,
    '{assembly_version}',
    to_jsonb(v_current_version + 1),
    true
  );
  UPDATE public.runs SET storyboard = v_storyboard WHERE id = v_run_id;

  SELECT scene INTO v_updated_scene
    FROM jsonb_array_elements(v_updated_sections) scene
   WHERE scene->>'scene_id' = p_scene_id;

  RETURN jsonb_build_object(
    'assemblyId', p_assembly_id,
    'previousVersion', v_current_version,
    'version', v_current_version + 1,
    'sceneId', p_scene_id,
    'scene', v_updated_scene
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reorder_agent_video_scenes(uuid,uuid,integer,text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_agent_video_scenes(uuid,uuid,integer,text[])
  TO service_role;
ALTER FUNCTION public.reorder_agent_video_scenes(uuid,uuid,integer,text[]) OWNER TO postgres;

REVOKE EXECUTE ON FUNCTION public.edit_agent_video_scene(uuid,uuid,integer,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_agent_video_scene(uuid,uuid,integer,text,text,text)
  TO service_role;
ALTER FUNCTION public.edit_agent_video_scene(uuid,uuid,integer,text,text,text) OWNER TO postgres;

COMMIT;
