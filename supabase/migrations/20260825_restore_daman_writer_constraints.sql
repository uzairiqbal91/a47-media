-- ENG-404 — restore the constraints Daman Markets lost on 2026-08-24.
--
-- APPLIED TO PROD 2026-08-25.
--
-- ─── What happened ───
--
-- `save_master_lens_version` carried only `writer_target_article_words` onto a new version (see the
-- companion file). On 2026-08-24 09:15 UTC an operator edited Daman Markets' master lens, creating
-- v3. v3 is `is_current` AND `is_definitive`, so it is what the writer reads — and it carries none
-- of the constraints a named person confirmed against v2 on 2026-08-17:
--
--     band 600–800 words · max sentence 20 words · forbid body questions · forbid body exclamations
--
-- `resolveWriterConstraints` reads the missing attestation as "confirmed nothing" and serves
-- `HOUSE_DEFAULT_CONSTRAINTS`, where both `forbid*` are FALSE.
--
-- ─── This is a tidy-up, not an incident response ───
--
-- Said plainly because the opposite is the easy assumption: that workspace was ARCHIVED at 12:03 the
-- same day, under three hours after the edit, and generated nothing in between. No content was
-- produced under house defaults. The row is restored because leaving a client's lens holding a false
-- record of what they agreed to is not a state worth keeping, not because anything is on fire.
--
-- ─── Why this restores rather than asks for re-confirmation ───
--
-- Nobody withdrew the agreement. An operator edited the lens TEXT; the attestation was destroyed by
-- a defect in the save path, not by a decision. Restoring v2's values onto v3 puts the client back
-- where they were before the edit — including the ORIGINAL confirmed_at and confirmed_by, because
-- stamping today's date would record an attestation that never happened, and by whom would be a lie
-- about a person.
--
-- ─── Scope ───
--
-- Exactly one row. Nine other lenses hold an attestation on their CURRENT version and are unharmed;
-- the companion file is what stops them joining this one on their next edit. The census at the
-- bottom is the check that this is still true when the file is run.

BEGIN;

-- Copy every carried column from v2 onto v3, and ONLY where v3 is still missing them — so a re-run,
-- or a hand-fix that landed first, cannot overwrite a newer real confirmation.
UPDATE lens_versions AS target
   SET writer_article_min_words                  = src.writer_article_min_words,
       writer_article_max_words                  = src.writer_article_max_words,
       writer_max_sentence_words                 = src.writer_max_sentence_words,
       writer_max_paragraph_sentences            = src.writer_max_paragraph_sentences,
       writer_max_paragraph_words                = src.writer_max_paragraph_words,
       writer_forbid_body_questions              = src.writer_forbid_body_questions,
       writer_forbid_body_exclamations           = src.writer_forbid_body_exclamations,
       writer_opening_summary_enabled            = src.writer_opening_summary_enabled,
       writer_opening_summary_bullet_count       = src.writer_opening_summary_bullet_count,
       writer_opening_summary_max_words_per_bullet = src.writer_opening_summary_max_words_per_bullet,
       writer_research_posture                   = src.writer_research_posture,
       writer_constraints_confirmed_at           = src.writer_constraints_confirmed_at,
       writer_constraints_confirmed_by           = src.writer_constraints_confirmed_by,
       writer_constraints_confirmed_by_name      = src.writer_constraints_confirmed_by_name
  FROM lens_versions AS src
 WHERE target.lens_id = '699ab82d-bdba-4720-bd90-04340d52ce31'
   AND target.version_number = 3
   AND target.writer_constraints_confirmed_at IS NULL   -- idempotent: never clobbers a real one
   AND src.lens_id = target.lens_id
   AND src.version_number = 2
   AND src.writer_constraints_confirmed_at IS NOT NULL; -- refuse to copy an empty source

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. The restored row:
--      SELECT version_number, is_current, is_definitive,
--             writer_article_min_words, writer_article_max_words, writer_max_sentence_words,
--             writer_forbid_body_questions, writer_forbid_body_exclamations,
--             writer_constraints_confirmed_at, writer_constraints_confirmed_by_name
--        FROM lens_versions
--       WHERE lens_id = '699ab82d-bdba-4720-bd90-04340d52ce31'
--       ORDER BY version_number;
--      -> v3 must now match v2 on every column above, INCLUDING the original confirmed_at date
--         (2026-08-04). A 2026-08-25 timestamp there means something re-stamped it — investigate.
--
-- 2. Nobody else is in this state (the census — expect ZERO rows):
--      SELECT l.id, w.name, v.version_number
--        FROM lens_versions v
--        JOIN lenses l ON l.id = v.lens_id
--        LEFT JOIN client_workspaces w ON w.id = l.client_workspace_id
--       WHERE v.lens_type = 'master'
--         AND v.is_current
--         AND v.writer_constraints_confirmed_at IS NULL
--         AND EXISTS (SELECT 1 FROM lens_versions p
--                      WHERE p.lens_id = v.lens_id
--                        AND p.version_number < v.version_number
--                        AND p.writer_constraints_confirmed_at IS NOT NULL);
