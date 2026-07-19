-- ============================================
-- Create replace_current_editorial_guideline_version() — atomic version flip
-- + insert for the editorial guideline rollback + insertGuidelineVersion paths.
-- Date: 2026-05-12
-- Plan: code-review residual C-005 (P2)
--
-- Problem
-- -------
-- editorial-guideline-rollback.ts (and the sibling insertGuidelineVersion in
-- editorial-guideline-persistence.ts) does two statements in sequence:
--
--   1. UPDATE editorial_guideline_versions SET is_current = false WHERE
--      editorial_guideline_id = X AND is_current = true;
--   2. INSERT new row with is_current = true;
--
-- If step 1 commits but step 2 fails — Vercel kills the function on the
-- network call, the JS client throws after a transient PostgREST error,
-- a 23505 races, etc. — the guideline ends up in a state where NO version
-- has is_current = true. The UI's "load current version" path returns null
-- and the AM can't see their guideline until manual intervention.
--
-- And the reverse — INSERT first, then UPDATE — collides with the
-- dm-2 UNIQUE partial index that B1 just shipped (20260512_promote_index_to_unique_editorial_guideline_is_current).
-- A brief two-current-row state is not legal.
--
-- The only correct fix is a single transaction. This function performs the
-- flip-prior-then-insert sequence atomically: either the new row appears
-- and is the only is_current row, or nothing happens at all.
--
-- Concurrency
-- -----------
-- The function takes a row-level lock on the editorial_guideline row first
-- via SELECT ... FOR UPDATE — this serializes concurrent rollback/insert
-- attempts for the same guideline. If two callers race, the second one
-- waits and then sees the bumped MAX(version_number), so the second
-- insert's version_number = MAX + 1 stays monotonic.
--
-- The dm-2 UNIQUE index on (editorial_guideline_id) WHERE is_current = true
-- gives us a DB-level safety net even if a buggy caller skipped this
-- function.
--
-- Signature
-- ---------
-- p_guideline_id    parent editorial_guidelines.id
-- p_json_payload    full payload for the new row
-- p_created_by      publishers.id (NULL allowed for service-role inserts)
-- p_is_approved     defaults to false (rollback never carries approval)
-- p_version_number  optional override; pass NULL to use MAX(version_number)+1
--
-- Returns the entire new row (caller casts to GuidelineVersionRow).
--
-- Idempotent migration: CREATE OR REPLACE FUNCTION + DROP-IF-EXISTS for
-- safety. The function body is the contract — callers depend on the
-- returned column shape.
-- ============================================

CREATE OR REPLACE FUNCTION replace_current_editorial_guideline_version(
  p_guideline_id   uuid,
  p_json_payload   jsonb,
  p_created_by     uuid,
  p_is_approved    boolean DEFAULT false,
  p_version_number int     DEFAULT NULL
)
RETURNS editorial_guideline_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_next_version_number int;
  v_new_row editorial_guideline_versions;
BEGIN
  -- Serialize concurrent rollback/insert attempts on the same guideline.
  -- The parent row exists; if not, the FK on editorial_guideline_versions
  -- would catch the INSERT below anyway, but locking the parent gives the
  -- second caller a deterministic wait point.
  PERFORM 1 FROM editorial_guidelines
    WHERE id = p_guideline_id
    FOR UPDATE;

  -- Resolve version_number: caller may force a value (used by the route
  -- when re-running the rollback for an explicit replay), or NULL means
  -- "next monotonic value".
  IF p_version_number IS NULL THEN
    SELECT COALESCE(MAX(version_number), 0) + 1
      INTO v_next_version_number
      FROM editorial_guideline_versions
     WHERE editorial_guideline_id = p_guideline_id;
  ELSE
    v_next_version_number := p_version_number;
  END IF;

  -- Flip prior is_current rows. There should be at most one thanks to the
  -- dm-2 UNIQUE partial index, but we use WHERE is_current = true rather
  -- than LIMIT 1 to be explicit about intent.
  UPDATE editorial_guideline_versions
     SET is_current = false
   WHERE editorial_guideline_id = p_guideline_id
     AND is_current = true;

  -- Insert the new current row. Inside the same transaction, the prior
  -- UPDATE has already cleared the is_current=true sibling — so this
  -- INSERT cannot violate the dm-2 UNIQUE index even before commit.
  INSERT INTO editorial_guideline_versions (
    editorial_guideline_id,
    version_number,
    json_payload,
    is_current,
    is_approved,
    version,
    created_by
  ) VALUES (
    p_guideline_id,
    v_next_version_number,
    p_json_payload,
    true,
    p_is_approved,
    1,
    p_created_by
  )
  RETURNING * INTO v_new_row;

  RETURN v_new_row;
END;
$$;

COMMENT ON FUNCTION replace_current_editorial_guideline_version(uuid, jsonb, uuid, boolean, int) IS
  'Atomic flip-prior-and-insert sequence for editorial_guideline_versions. '
  'Used by the rollback path (R27) and insertGuidelineVersion (U3) to '
  'eliminate the zero-is_current window when the JS-side flip + INSERT '
  'race against a Vercel function-kill. See C-005.';

-- ============================================
-- Permissions
-- ============================================
-- SECURITY DEFINER plus an explicit search_path so the function runs with
-- the migration owner's privileges regardless of caller role. RLS on
-- editorial_guideline_versions still applies for SELECT paths in the
-- application — this function only writes.

REVOKE ALL ON FUNCTION replace_current_editorial_guideline_version(uuid, jsonb, uuid, boolean, int) FROM PUBLIC;

-- Grant execute to the service role only; the application invokes via the
-- service-role client when emitting writes. The anon and authenticated
-- roles must NOT be able to call this function directly.
GRANT EXECUTE ON FUNCTION replace_current_editorial_guideline_version(uuid, jsonb, uuid, boolean, int) TO service_role;
