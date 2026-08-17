-- §15 U9 (R2, R19) — a client's stated article word CAP becomes something that counts.
--
-- Plan: docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md (U9, KTD9)
--
-- ─── Why two more columns, when writer_target_article_words already exists ───
--
-- `writer_target_article_words` is a PROMPT TARGET and nothing more. It shapes a line in the writer
-- prompt and nothing reads the finished piece back. Run `3d522cf0` asked for 700 words and produced
-- roughly 1,100 — which is why correcting a client's stored target is not, on its own, enough to
-- honour their stated cap. A target is what we ask for; a band is what we check.
--
-- Daman Markets is the measured instance: their §15 says articles run 600-800 words, their stored
-- target is 1,570, and nothing has ever counted. A compliance check pointed at their §15 today
-- would report a violation on every article, for a limit nothing has ever enforced.
--
-- ─── Why a BAND and not a single maximum ───
--
-- Clients write bands ("600-800 words"), and a minimum is a real editorial rule: a 200-word piece
-- against a 600-word floor is as far from the client's publication as a 1,600-word one. Both bounds
-- are independently nullable, so "at most 800, no floor" is expressible.
--
-- ─── THE ALL-OR-NOTHING GROUP, AND WHY IT IS ITS OWN (U9 step 2) ───
--
-- `readConfirmationFromRow` reads the five ENG-241 migrated fields as ONE group that THROWS on a
-- mixed set. Adding these two to that group would break generation for every already-confirmed
-- client the moment the columns land — every existing confirmed row has the five present and these
-- two NULL, which that group reads as "mixed" — and it would break with LOCALLY PASSING TESTS,
-- because the fixtures are fully populated. So these two form their OWN group: both NULL (no band
-- confirmed) or both well-typed. A confirmation that predates them stays valid.
--
-- ─── Guard trigger: deliberately NOT added, same reasoning as writer_target_article_words ───
--
-- `20260807_lens_writer_constraints_columns.sql` guards the ATTESTATION columns — the ones whose
-- forgery puts a named person's approval on a decision they never made. A word band claims nothing
-- about who approved it, and the blast radius of an owner setting their own is their own
-- workspace's article length, inside the band this migration checks. Re-issuing the whole guard
-- function from here would risk the existing arms on a hand-run production migration for an
-- exposure that small. If these ever acquire attribution columns, they move under the trigger at
-- the same time.
--
-- APPLY TO PROD BY HAND before the deploy that reads them. Idempotent.

alter table public.lens_versions
  add column if not exists writer_article_min_words integer;

alter table public.lens_versions
  add column if not exists writer_article_max_words integer;

comment on column public.lens_versions.writer_article_min_words is
  'Confirmed article word FLOOR, or NULL for none. Paired with writer_article_max_words as their '
  'own all-or-nothing confirmation group — never folded into the five ENG-241 migrated fields, '
  'which would invalidate every existing confirmation the moment these columns landed.';

comment on column public.lens_versions.writer_article_max_words is
  'Confirmed article word CAP, or NULL for none. Checked deterministically against the finished '
  'piece by validateArticleLength (§15 U9); a violation is repaired on the §15 path and the piece '
  'is saved whatever happens — it never reaches the article-requirements repair, which throws.';

-- Same band as PLAUSIBLE_ARTICLE_WORDS in src/lib/lens/writer-constraints.ts, pinned equal by the
-- test suite so a literal here and a constant there cannot drift into two definitions of plausible.
alter table public.lens_versions
  drop constraint if exists lens_versions_article_word_band;
alter table public.lens_versions
  add constraint lens_versions_article_word_band
  check (
    (writer_article_min_words is null or (writer_article_min_words >= 80 and writer_article_min_words <= 3000))
    and (writer_article_max_words is null or (writer_article_max_words >= 80 and writer_article_max_words <= 3000))
    -- A floor above the cap is a band no article can satisfy — every piece violates, forever, and
    -- the operator clears each one by hand. Refused at the database so no route, seed or backfill
    -- can create it.
    and (writer_article_min_words is null
         or writer_article_max_words is null
         or writer_article_min_words <= writer_article_max_words)
  );
