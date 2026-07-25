-- ============================================
-- Delete the stale `json_payload.is_definitive` copy from lens_versions (ENG-173)
-- Date: 2026-07-26
-- Follows: ENG-122 / PR #442 (20260725_fix_promote_master_definitive_already_branch.sql),
--          which fixed the CONSUMERS of this duplicate without removing the duplicate.
--
-- ─── What this removes ───
--
-- `lens_versions.is_definitive` is the COLUMN and the single source of truth.
-- `json_payload->>'is_definitive'` was a generate-time copy baked into the blob when a
-- version was created, and later re-copied on every master save. Nothing ever kept it in
-- sync with a promotion, because the two writers that move the column are column-only:
--
--   * `promote_master_to_definitive` sets the target's column and clears the prior
--     Definitive's column;
--   * `master-lens-saver.ts` demotes every sibling version with a bare
--     `UPDATE lens_versions SET is_definitive = false`.
--
-- So the blob drifted in BOTH directions. Measured on prod 2026-07-25 (111 rows):
--
--   | column true                                | 63 |
--   | payload true                               | 55 |
--   | column true, payload NOT true              | 13 |  -> Definitive lens renders as Draft
--   | payload true, column false                 |  5 |  -> UNAPPROVED Draft renders as Definitive
--
-- The second direction is the dangerous one: "Definitive" is the label that means the
-- writer agent may publish in that client's voice autonomously.
--
-- ─── Why deletion rather than a re-sync ───
--
-- A re-sync leaves two fields with the same name and re-opens the drift the moment any
-- column-only writer runs again. The ENG-122 review found that PR's own UX fix was inert
-- precisely because a reader reached for the payload — the obvious-looking field with the
-- right name. While both exist, every future reader has a coin-flip chance of picking the
-- wrong one, and picking wrong fails SILENTLY in both directions.
--
-- ─── Deploy ordering: none required ───
--
-- This may be applied BEFORE or AFTER the code deploy. Pre-ENG-173 code read the payload
-- only as a fallback OR'd after the server column flag:
--     (masterLensDefinitiveSet && serverFlagDescribesDisplayed) || readIsDefinitive(payload)
-- Stripping the key can therefore only ever turn a `true` into a `false` on the 5 rows
-- whose column already says false — i.e. it STOPS an unapproved Draft from rendering as
-- Definitive. The 13 column-true rows keep rendering Definitive via the server flag, which
-- does not consult the payload. Running this early strictly improves correctness.
--
-- ─── Idempotent ───
--
-- `jsonb - 'key'` on a blob without that key is a no-op, so a re-run changes nothing. The
-- assertions below still pass on a second run.
-- ============================================

BEGIN;

DO $$
DECLARE
  v_total_before        bigint;
  v_col_true_before     bigint;
  v_key_present_before  bigint;
  v_total_after         bigint;
  v_col_true_after      bigint;
  v_key_present_after   bigint;
BEGIN
  SELECT count(*),
         count(*) FILTER (WHERE is_definitive),
         count(*) FILTER (WHERE json_payload ? 'is_definitive')
    INTO v_total_before, v_col_true_before, v_key_present_before
    FROM lens_versions;

  RAISE NOTICE 'ENG-173 before: % rows, % column-true, % carrying the payload key',
    v_total_before, v_col_true_before, v_key_present_before;

  -- The whole migration. `json_payload` is NOT NULL in practice but guard anyway so a NULL
  -- blob is left alone rather than turned into NULL - 'key' = NULL.
  UPDATE lens_versions
     SET json_payload = json_payload - 'is_definitive'
   WHERE json_payload IS NOT NULL
     AND json_payload ? 'is_definitive';

  SELECT count(*),
         count(*) FILTER (WHERE is_definitive),
         count(*) FILTER (WHERE json_payload ? 'is_definitive')
    INTO v_total_after, v_col_true_after, v_key_present_after
    FROM lens_versions;

  -- AC: the key is gone everywhere.
  IF v_key_present_after <> 0 THEN
    RAISE EXCEPTION 'ENG-173: % rows still carry json_payload.is_definitive after the update',
      v_key_present_after;
  END IF;

  -- AC: the COLUMN is untouched. This is the assertion that matters — the whole point is
  -- that the source of truth does not move. A change here means the UPDATE hit the wrong
  -- field and the transaction must roll back.
  IF v_col_true_after <> v_col_true_before THEN
    RAISE EXCEPTION 'ENG-173: is_definitive COLUMN changed (% -> %) — rolling back',
      v_col_true_before, v_col_true_after;
  END IF;

  -- Paranoia: no rows created or destroyed.
  IF v_total_after <> v_total_before THEN
    RAISE EXCEPTION 'ENG-173: row count changed (% -> %) — rolling back',
      v_total_before, v_total_after;
  END IF;

  RAISE NOTICE 'ENG-173 after: % rows, % column-true (unchanged), % carrying the payload key',
    v_total_after, v_col_true_after, v_key_present_after;
END $$;

COMMIT;

-- ─── Verify (run separately after COMMIT) ───
--
--   SELECT count(*)                                              AS total,
--          count(*) FILTER (WHERE is_definitive)                 AS col_true,
--          count(*) FILTER (WHERE json_payload ? 'is_definitive') AS key_present
--     FROM lens_versions;
--
-- Expected on prod: total 111, col_true 63, key_present 0.
