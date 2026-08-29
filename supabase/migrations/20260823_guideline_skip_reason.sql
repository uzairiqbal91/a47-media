-- ENG-372 — a §15 check that correctly declines to run must say so on the row.
--
-- `content_outputs.guideline_verdict` stays NULL when the check does not run, and NULL means four
-- different things that no stored field distinguishes:
--
--   * the row predates the feature (2026-08-17);
--   * the format is not article text, so the check never enters it by design;
--   * the article body was unresolved, so the check was gated off;
--   * the workspace switch was off (a `console.warn` only, and serverless log retention does not
--     span the 14-day window anyone would ask about).
--
-- Answering "why is this piece unjudged?" therefore needed a three-table join across
-- `content_outputs`, `runs` and `format_specs` plus a git-history lookup — which is exactly what
-- ENG-368 cost. The repo convention already says this:
-- `docs/solutions/conventions/a-correct-skip-must-record-that-it-skipped.md`.
--
-- The case that makes it more than tidiness: 135 outputs in the ENG-368 window were free-form text
-- runs whose `format_intent` carried no `text_kind`, so `isArticleTextRequest` read that absence as
-- "not an article" — on runs described as "Blog post about Reid Hoffman's optimistic views…" and
-- "US Blue Chip Stock Market Movements". Those are articles. ENG-343 has since closed the intake by
-- making `text_kind` structurally required at the wire. What was never closed is that the skip left
-- NO TRACE: nothing on the row, and nothing in any log outliving a fortnight, said the client's own
-- editorial rules had not been applied to a piece that shipped.
--
-- ─── Non-gating by construction ───
--
-- This column is DIAGNOSTIC. It is read by the coverage report and by nothing else. It must never
-- be added to `verify-ownership.ts`'s gate-read select lists, to the publish route's select, or to
-- the `gateReadFiles` array in `pipeline-content-class.test.ts` — the same standing warning
-- `article_requirements_status` carries. A sweep that "adds the new column to both lists like
-- content_class and guideline_verdict" would turn a recorded skip into a publish refusal.
--
-- ─── Deliberately not backfilled ───
--
-- Historical rows keep a NULL reason. A backfill would have to infer, per row, which of the four
-- causes applied — from data that does not distinguish them, which is the whole defect. Inventing
-- that history would make the column lie on precisely the rows the ticket exists to explain. Rows
-- created before this ships are identified by their `created_at`, not by a guessed value.

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS guideline_skip_reason text;

COMMENT ON COLUMN public.content_outputs.guideline_skip_reason IS
  'ENG-372. Why the §15 guideline check did not run: not_article_format | body_unresolved | '
  'enforcement_disabled. NULL when the check ran (see guideline_verdict) or when the row predates '
  '2026-08-23. Diagnostic only — never read by a gate.';

-- The three reasons the pipeline can record. A CHECK rather than an enum type so a later reason is
-- one migration, not a type alteration; NULL stays legal because it is the common case (the check
-- ran, or the row is older than this column).
ALTER TABLE public.content_outputs
  DROP CONSTRAINT IF EXISTS content_outputs_guideline_skip_reason_check;

ALTER TABLE public.content_outputs
  ADD CONSTRAINT content_outputs_guideline_skip_reason_check
  CHECK (guideline_skip_reason IS NULL OR guideline_skip_reason IN (
    'not_article_format',
    'body_unresolved',
    'enforcement_disabled'
  ));

-- The report reads "unjudged pieces, grouped by why". Partial: rows carrying a reason are the small
-- minority, and the index has no business being consulted for the judged ones.
CREATE INDEX IF NOT EXISTS content_outputs_guideline_skip_reason_idx
  ON public.content_outputs (guideline_skip_reason)
  WHERE guideline_skip_reason IS NOT NULL;
