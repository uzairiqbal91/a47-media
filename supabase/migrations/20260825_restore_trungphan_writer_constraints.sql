-- ENG-404 — restore the constraints andre-trungphan lost to the regenerate path.
--
-- APPLIED TO PROD 2026-08-25, after PR #679 (the generator carry-forward) had DEPLOYED — that order
-- matters: restoring while the old code was still live would have let the next regenerate wipe it
-- again. 1 row updated; post-apply census returned zero affected workspaces.
--
-- ⚠ CORRECTION vs PR #679's description, recorded because that text is permanent and wrong. It said
-- "v1 2026-08-17 ... both forbid* TRUE". Both details were carried over from the Daman Markets case
-- by mistake. This client's v1 was confirmed **2026-08-20**, and its two `forbid*` rules are both
-- **FALSE** — they were never switched on. What WAS lost, and is now restored, is the 500-700 word
-- band, the 20-word sentence cap and the attestation naming who agreed. The defect, the fix and the
-- blast radius are unchanged; only these two specifics were wrong.
--
-- ═══ What happened, and why it took three ordinary actions ═══
--
-- `generateMasterLensForClient` carried only `writer_target_article_words` onto a regenerated
-- version. The band, the four voice rules and the three attestation columns were dropped BY DESIGN —
-- a decision recorded in the generator as "attestations about prose this row does not contain".
--
-- That reasoning reads as the cautious choice and is the opposite of one: `HOUSE_DEFAULT_CONSTRAINTS`
-- sets both `forbid*` to FALSE and states no band, so dropping the attestation does not withhold a
-- rule, it DISARMS one.
--
--   v1  confirmed 2026-08-20 by pengu: band 500-700, sentence cap 20 (both forbid* FALSE here)
--   v2  2026-08-25  regenerate -> every constraint column NULL
--   v3  2026-08-25  lens review applied onto v2 -> still NULL, then PROMOTED
--
-- Three ordinary actions — regenerate, review, promote — and no warning at any step. This is the
-- companion to the save-path fix applied 2026-08-25; the same defect lived on the generate path.
--
-- ═══ Scope: one row, and it is a TEST workspace ═══
--
-- A census of every active workspace whose live lens lacks constraints an older version carried
-- returned exactly this one. No real client lost anything. The census at the foot is the check that
-- this is still true when the file runs.

BEGIN;

-- Copy the confirmed columns from v1 onto the live version, and ONLY where the target still lacks
-- them — so a re-run, or a real re-confirmation that landed first, cannot be overwritten.
UPDATE lens_versions AS target
   SET writer_article_min_words                    = src.writer_article_min_words,
       writer_article_max_words                    = src.writer_article_max_words,
       writer_max_sentence_words                   = src.writer_max_sentence_words,
       writer_max_paragraph_sentences              = src.writer_max_paragraph_sentences,
       writer_max_paragraph_words                  = src.writer_max_paragraph_words,
       writer_forbid_body_questions                = src.writer_forbid_body_questions,
       writer_forbid_body_exclamations             = src.writer_forbid_body_exclamations,
       writer_opening_summary_enabled              = src.writer_opening_summary_enabled,
       writer_opening_summary_bullet_count         = src.writer_opening_summary_bullet_count,
       writer_opening_summary_max_words_per_bullet = src.writer_opening_summary_max_words_per_bullet,
       writer_research_posture                     = src.writer_research_posture,
       -- The ORIGINAL date and person. Stamping today would record an attestation that never
       -- happened, and name someone as having made it.
       writer_constraints_confirmed_at             = src.writer_constraints_confirmed_at,
       writer_constraints_confirmed_by             = src.writer_constraints_confirmed_by,
       writer_constraints_confirmed_by_name        = src.writer_constraints_confirmed_by_name
  FROM lens_versions AS src
  JOIN lenses l ON l.id = src.lens_id
 WHERE l.client_workspace_id = '428450e4-2934-4af0-ba4d-418cc809ed62'
   AND src.lens_type = 'master'
   AND src.version_number = 1
   AND src.writer_constraints_confirmed_at IS NOT NULL   -- refuse to copy an empty source
   AND target.lens_id = src.lens_id
   AND target.is_current
   AND target.writer_constraints_confirmed_at IS NULL;   -- idempotent; never clobbers a real one

COMMIT;

-- ═══ Verify (prod, after hand-apply) ═══
-- 1. The live version now carries them:
--      SELECT v.version_number, v.is_current, v.is_definitive,
--             v.writer_article_min_words, v.writer_article_max_words,
--             v.writer_forbid_body_questions, v.writer_forbid_body_exclamations,
--             v.writer_constraints_confirmed_at::date, v.writer_constraints_confirmed_by_name
--        FROM lens_versions v JOIN lenses l ON l.id = v.lens_id
--       WHERE l.client_workspace_id = '428450e4-2934-4af0-ba4d-418cc809ed62'
--         AND v.lens_type = 'master' ORDER BY v.version_number;
--      -> v3 matches v1, INCLUDING the original 2026-08-20 date. A 2026-08-25 date there means
--         something re-stamped it — investigate rather than accept.
--
-- 2. Nobody else is in this state (expect ZERO rows):
--      SELECT w.name, v.version_number
--        FROM client_workspaces w
--        JOIN lenses l ON l.client_workspace_id = w.id AND l.archived_at IS NULL
--        JOIN lens_versions v ON v.lens_id = l.id AND v.lens_type = 'master' AND v.is_definitive
--       WHERE w.archived_at IS NULL
--         AND v.writer_constraints_confirmed_at IS NULL
--         AND EXISTS (SELECT 1 FROM lens_versions p WHERE p.lens_id = v.lens_id
--                       AND p.writer_constraints_confirmed_at IS NOT NULL);
