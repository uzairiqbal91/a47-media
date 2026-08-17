-- §15 U9 / R19 — correct the confirmed limits that disagree with the client's own §15.
--
-- Plan: docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md (U9 steps 3-4)
-- PREREQUISITE: 20260817_lens_article_word_band.sql (the two columns this sets). The filename is
-- deliberately its dependency's name plus a suffix, so filename order IS apply order — the same
-- precedent as `20260716_client_onboarding_status_block_writes.sql`. Named
-- `20260817_correct_limits_…` it sorted BEFORE the columns existed and the replay failed on an
-- undefined column, which is the same failure a hand-apply in the wrong order would hit on prod.
--
-- ─── THE ENUMERATION (U9 step 3), done before anything was corrected ───
--
-- All 19 DEFINITIVE master lens versions were checked on 2026-08-17 against their own §15 text,
-- across all four §15 fields. Daman was found by hand first and nothing said it was the only one,
-- so the whole fleet was read rather than assumed:
--
--   CONFIRMED, §15 states a countable length limit, and they disagree → Daman Markets ONLY.
--   CONFIRMED, §15 states no countable length limit → A47 News, Asad_test, Daman QA Test Asad,
--       MENA Fintech, south asian desk, South Era Network, takaful emarat, xyz-2. Nothing to
--       correct: "consumable in under one minute", "Limited to 1-2 per post" and "Prioritize
--       clarity over fixed word counts" are not length limits, and reading them as ones is the
--       false positive that once turned "Headlines are 3-8 words" into an 8-word sentence cap.
--   NOT CONFIRMED → berita ks, Geo, HarPalGeo, Myco Sports, New York Times, says.my, THR, xyz,
--       ZZ Gate Test 5 Aug, ZZ U9b Test. There is no confirmed value to disagree with; the card
--       now pre-fills from §15, so their first confirmation starts from what the client wrote.
--
-- Daman Markets, version e650cc65-0b40-4be4-a7ac-aad4df4f2600, four disagreements:
--
--   §15 says                                     confirmed today   corrected here
--   ------------------------------------------   ---------------   ------------------------
--   "Do not use sentences over 20 words."        25                20        ✅
--   "Minimum/Maximum article length 600/800"     (no band at all)  600-800   ✅
--   target length                                1570              700       ✅
--   "Any paragraph ... not exceed 48 words."     NULL              NOT SET   ⚠ see below
--   "Any bullet point ... not exceed 28 words."  NULL              NOT SET   ⚠ see below
--
-- ─── WHY THE LAST TWO ARE DELIBERATELY LEFT ALONE ───
--
-- `writer_max_paragraph_words` and `writer_opening_summary_max_words_per_bullet` are two of the
-- FIVE ENG-241 migrated fields, which `readConfirmationFromRow` reads as ONE all-or-nothing group
-- that THROWS on a mixed set. Daman's row has all five NULL — a LEGACY confirmation. Setting one or
-- two of them makes the group mixed, `resolveWriterConstraints` throws, and GENERATION BREAKS FOR
-- DAMAN. Setting all five instead would put `research_posture` and `opening_summary_enabled` values
-- under a named person's confirmation timestamp for decisions they never made — manufacturing an
-- approval, which is precisely what the legacy/complete split exists to prevent.
--
-- So those two are an OPERATOR action, not a data migration. The writer-constraints card now
-- pre-fills from §15 and shows the disagreement beside the box (R4, R5), so confirming Daman's
-- full set is one visit with the client's own numbers already in place.
--
-- ─── WHY 700 AND NOT 800 FOR THE TARGET ───
--
-- The target is what the writer AIMS at; the band is what the finished piece is COUNTED against.
-- A target set AT the cap guarantees overruns — `articleWordBand` spreads ±25% around it, so 800
-- would ask for up to 1,000 against a hard 800 limit. 700 is the midpoint of the client's own
-- stated band and leaves the writer room on both sides.
--
-- ─── CLIENT NOTIFICATION IS NOT AUTOMATED AND MUST NOT BE ───
--
-- R19 requires the change be ANNOUNCED to the affected client rather than shipped silently. Two
-- things visibly change for Daman on the deploy that carries this: their articles drop from ~1,570
-- words to 600-800, and their sentence cap drops from 25 to 20 — and the second REWRITES THE PROSE
-- OF EVERY ARTICLE, because `enforceConstraints` edits to whatever cap is confirmed. That is a
-- conversation, not a migration comment. Owner: Andre.
--
-- Idempotent: scoped by version id, and re-running sets the same values.

UPDATE public.lens_versions
   SET writer_max_sentence_words = 20,
       writer_article_min_words = 600,
       writer_article_max_words = 800,
       writer_target_article_words = 700
 WHERE id = 'e650cc65-0b40-4be4-a7ac-aad4df4f2600'
   AND lens_type = 'master';
