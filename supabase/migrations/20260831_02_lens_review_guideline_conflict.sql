-- ENG-391 — let the Master Lens reviewer report a conflict with the EDITORIAL GUIDELINE.
--
-- The reviewer reads the Lens, the sample lens, the QA lens and the interview: four descriptions of
-- one publisher's VOICE. The writer prompt carries the Lens AND the client's editorial guideline on
-- every run, and until now no reader held both, so a Lens that instructs the writer against the
-- client's own operational rules was invisible.
--
-- Daman Markets is the live case. Guideline §15: "Do not use overly technical language or jargon…
-- explain what it means, such that it makes sense to a beginner-level reader." Their Master Lens
-- says the opposite in five places, one of which names the exact terms to leave undefined. Both
-- documents reach the writer together; the specific instruction wins.
--
-- Widening only. Every existing category stays valid, so no row can be invalidated by this and no
-- backfill is required.
alter table lens_review_findings
  drop constraint if exists lens_review_findings_category_check;

alter table lens_review_findings
  add constraint lens_review_findings_category_check
  check (category = any (array[
    'self_contradiction',
    'sample_disproves',
    'interview_dropped',
    'too_vague',
    'guideline_conflict'
  ]));
