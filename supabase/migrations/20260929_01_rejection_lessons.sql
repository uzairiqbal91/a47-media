-- ENG-892 — every rejection reason teaches that workspace's future pieces.
--
-- ─── WHAT CHANGES ───
--
-- A rejection is distilled into 1–5 lessons that are ACTIVE at once (`status = 'applied'`); dismiss
-- and revert are the undo. Each lesson says which stage it governs (`targets`), may carry a
-- deterministic ban (`check_spec`), and a lesson a later rejection repeats is merged into
-- (`hit_count`, `last_seen_at`, `evidence`) instead of being dropped. When a workspace's lessons
-- outgrow the prompt budget, a consolidated sheet (`workspace_lesson_sheets`) carries all of them.
-- The finished carousel copy is checked against them and the result is recorded on the piece
-- (`content_outputs.lesson_check`).
--
-- Two concurrent rejections with the same reason must not make two active copies of one lesson, so
-- each lesson carries its normalised text (`rule_key`, written by the app) and an active lesson's key is
-- unique per workspace: the second insert fails with 23505 and the app merges it into the first.
-- Exact duplicates already active are collapsed into the most recent first (the others are marked
-- `dismissed`, with a `merged_into` evidence entry, and their hits added to the one kept).
--
-- ─── APPLY BY HAND, STAGING THEN PRODUCTION ───
--
-- The code tolerates every column here being absent (merge-then-apply): the lesson loader and the
-- capture fall back to the pre-ENG-892 columns, the lesson-check record write is a logged no-op, and
-- the detail route drops `lesson_check` from its select. In that window lessons are still captured
-- (active) and delivered, but without targets, merge counts or the piece record.
--
-- Idempotent (IF NOT EXISTS / DROP ... IF EXISTS / guarded constraint adds). Re-running is safe.
--
--   Pre-check:  SELECT column_name FROM information_schema.columns
--                WHERE table_schema = 'public' AND table_name = 'workspace_learning_rules';
--   Post-check: the six new columns exist (`rule_key` a plain column, not generated); the unique index
--               workspace_learning_rules_active_key_uidx exists; `SELECT to_regclass('public.workspace_lesson_sheets')`
--               is not null; `content_outputs.lesson_check` exists; authenticated holds SELECT only
--               on both learning tables (`has_table_privilege('authenticated', ..., 'INSERT')` false);
--               `md5(prosrc)` of content_outputs_block_sources_writes is 9cd451581af37b26bfae87e13e4953f8
--               and authenticated cannot EXECUTE it.
--
-- No new SECURITY DEFINER function; the existing client-write guard on content_outputs gains the
-- `lesson_check` arms (see the end). Lesson writes go through service-role routes after
-- `resolveWorkspaceActor` (owner or staff); RLS stays staff-read, as on the ENG-39 table.

BEGIN;

-- ─── workspace_learning_rules: the lesson ────────────────────────────────────────────────────────

ALTER TABLE public.workspace_learning_rules
  ADD COLUMN IF NOT EXISTS targets text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS check_spec jsonb,
  ADD COLUMN IF NOT EXISTS hit_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Existing rows: last seen when they were resolved (or made), and their one rejection as evidence.
UPDATE public.workspace_learning_rules
   SET last_seen_at = COALESCE(resolved_at, created_at)
 WHERE last_seen_at IS NULL;

UPDATE public.workspace_learning_rules
   SET evidence = jsonb_build_array(jsonb_build_object(
         'reason', origin_reason,
         'content_output_id', content_output_id,
         'created_by', created_by,
         'at', created_at))
 WHERE evidence = '[]'::jsonb
   AND origin_reason IS NOT NULL;

ALTER TABLE public.workspace_learning_rules
  ALTER COLUMN last_seen_at SET DEFAULT now(),
  ALTER COLUMN last_seen_at SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'workspace_learning_rules_targets_known'
  ) THEN
    ALTER TABLE public.workspace_learning_rules
      ADD CONSTRAINT workspace_learning_rules_targets_known
      CHECK (targets <@ ARRAY['copy', 'caption', 'visual', 'topic', 'sourcing', 'format']::text[]);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'workspace_learning_rules_hit_count_positive'
  ) THEN
    ALTER TABLE public.workspace_learning_rules
      ADD CONSTRAINT workspace_learning_rules_hit_count_positive CHECK (hit_count >= 1);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'workspace_learning_rules_check_spec_object'
  ) THEN
    ALTER TABLE public.workspace_learning_rules
      ADD CONSTRAINT workspace_learning_rules_check_spec_object
      CHECK (check_spec IS NULL OR jsonb_typeof(check_spec) = 'object');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'workspace_learning_rules_evidence_array'
  ) THEN
    ALTER TABLE public.workspace_learning_rules
      ADD CONSTRAINT workspace_learning_rules_evidence_array CHECK (jsonb_typeof(evidence) = 'array');
  END IF;
END $$;

-- The loader's order: most repeated, then most recent, among a workspace's active lessons.
CREATE INDEX IF NOT EXISTS workspace_learning_rules_active_order_idx
  ON public.workspace_learning_rules (client_workspace_id, hit_count DESC, last_seen_at DESC)
  WHERE status = 'applied';

-- The normalised text (the app's `lessonKey`: lower case, letters, combining marks and digits,
-- single spaces). A PLAIN column the app writes on every insert and text change — not a generated
-- one: Postgres's `[[:alnum:]]` and locale `lower()` can disagree with the app on combining marks
-- (Devanagari vowel signs, Arabic harakat), and a unique violation on a key the app cannot compute
-- could never be matched back to its row. (A database that got the earlier generated draft of this
-- column keeps its values and loses the expression.)
ALTER TABLE public.workspace_learning_rules
  ADD COLUMN IF NOT EXISTS rule_key text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'workspace_learning_rules'
       AND column_name = 'rule_key' AND is_generated = 'ALWAYS'
  ) THEN
    ALTER TABLE public.workspace_learning_rules ALTER COLUMN rule_key DROP EXPRESSION;
  END IF;
END $$;

-- Existing rows: the closest SQL equivalent of the app's key. The app also matches on its own key of
-- the text, so a row whose SQL key differs is still found.
UPDATE public.workspace_learning_rules
   SET rule_key = btrim(regexp_replace(lower(rule_text), '[^[:alnum:]]+', ' ', 'g'))
 WHERE rule_key IS NULL;

-- Exact duplicates among ACTIVE lessons collapse into the most recent before the key goes unique.
WITH ranked AS (
  SELECT id,
         first_value(id) OVER w AS keep_id,
         row_number() OVER w AS rn
    FROM public.workspace_learning_rules
   WHERE status = 'applied'
  WINDOW w AS (PARTITION BY client_workspace_id, rule_key ORDER BY last_seen_at DESC, created_at DESC, id)
),
dupes AS (
  SELECT id, keep_id FROM ranked WHERE rn > 1
),
counted AS (
  UPDATE public.workspace_learning_rules k
     SET hit_count = k.hit_count + d.n
    FROM (SELECT keep_id, count(*)::int AS n FROM dupes GROUP BY keep_id) d
   WHERE k.id = d.keep_id
  RETURNING k.id
)
UPDATE public.workspace_learning_rules r
   SET status = 'dismissed',
       resolved_at = now(),
       resolved_by = NULL,
       evidence = r.evidence || jsonb_build_array(jsonb_build_object(
         'merged_into', d.keep_id, 'by', 'ENG-892 migration', 'at', now()))
  FROM dupes d
 WHERE r.id = d.id;

CREATE UNIQUE INDEX IF NOT EXISTS workspace_learning_rules_active_key_uidx
  ON public.workspace_learning_rules (client_workspace_id, rule_key)
  WHERE status = 'applied';

COMMENT ON TABLE public.workspace_learning_rules IS
  'Per-workspace lessons from rejections (ENG-39, ENG-892). A rejection reason is distilled into 1-5 lessons, active at once (status applied); dismiss/revert are the undo. proposed survives only on rows written before ENG-892.';
COMMENT ON COLUMN public.workspace_learning_rules.targets IS
  'ENG-892. Stages the lesson governs: copy, caption, visual, topic, sourcing, format. Empty on pre-ENG-892 rows (the loader infers from the text). visual lessons reach the slide painter.';
COMMENT ON COLUMN public.workspace_learning_rules.check_spec IS
  'ENG-892. The deterministic bans run on the finished copy: {"bans":[{"field":"caption|slides|all","pattern":"hashtags|emoji|exclamation_marks"}]}. A closed list; never a model-written regex. {"bans":[]} = explicitly none; NULL = never inferred (the app infers once from the text and stores it).';
COMMENT ON COLUMN public.workspace_learning_rules.rule_key IS
  'ENG-892. The lesson text normalised by the app (lessonKey: lower case, letters, combining marks, digits), written with every insert and text change; pre-ENG-892 rows backfilled in SQL. Unique per workspace among active lessons, so concurrent rejections cannot make two active copies of one lesson. Any writer of rule_text must write it.';
COMMENT ON COLUMN public.workspace_learning_rules.hit_count IS
  'ENG-892. How many rejections taught this lesson. A repeat merges here instead of being dropped.';
COMMENT ON COLUMN public.workspace_learning_rules.evidence IS
  'ENG-892. The most recent rejections that taught or re-taught this lesson: [{reason, content_output_id, created_by, at}], newest last, at most 20.';

-- ─── workspace_lesson_sheets: every active lesson, merged, when they outgrow the budget ──────────

CREATE TABLE IF NOT EXISTS public.workspace_lesson_sheets (
  client_workspace_id uuid PRIMARY KEY REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  lessons             jsonb NOT NULL CHECK (jsonb_typeof(lessons) = 'array'),
  source_hash         text NOT NULL,
  lesson_count        integer NOT NULL CHECK (lesson_count >= 0),
  model               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.workspace_lesson_sheets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_lesson_sheets_staff_select ON public.workspace_lesson_sheets;
CREATE POLICY workspace_lesson_sheets_staff_select
  ON public.workspace_lesson_sheets FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

REVOKE ALL ON public.workspace_lesson_sheets FROM anon, authenticated;
GRANT SELECT ON public.workspace_lesson_sheets TO authenticated;
GRANT ALL ON public.workspace_lesson_sheets TO service_role;

COMMENT ON TABLE public.workspace_lesson_sheets IS
  'ENG-892. One per workspace: its active lessons merged into a shorter list [{text, targets}] when they exceed the prompt budget. Used only while source_hash matches the active set; otherwise the loader shortens every lesson instead. Nothing is dropped either way.';

-- ─── content_outputs.lesson_check: the output check, per piece ───────────────────────────────────

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS lesson_check jsonb;

COMMENT ON COLUMN public.content_outputs.lesson_check IS
  'ENG-892. The finished carousel/graphic copy checked against the run''s lessons: {status: passed|repaired|flagged|unchecked, bans, initialViolations, violations, rewritten, judgedLessonIds, copyFingerprint, ...}. Server-managed (the client-write guard trigger refuses it). Not read by the publish gate; flagged or unchecked (against the workspace''s currently active lessons) stops the morning plan''s automatic approval, and its slot holds the piece, so a person looks.';

-- ─── content_outputs.lesson_check is server-managed ─────────────────────────────────────────────
--
-- `content_outputs_update_own` / `_insert_own` let the run's publisher write their own rows through
-- PostgREST, and `lesson_check` is what holds the morning plan's unattended approval — so a client
-- could clear a flagged record and have the piece stamped. The client-write guard trigger refuses it,
-- exactly like the other server-managed columns: the 20260821 body, byte for byte, plus one arm on
-- INSERT and one on UPDATE. (The service role — every server write of the record — is exempt.)
--
-- Refuses to run over a guard function it does not know: the live body must be the 20260821 one
-- (md5 3c33185a2f0ea45fbb9434c8de7d91e8, staging 2026-09-29) or this one (re-run). Anything else
-- means another migration changed the guard since; merge the lesson_check arms into it by hand.
DO $guard$
DECLARE
  live_digest text;
BEGIN
  SELECT md5(p.prosrc) INTO live_digest
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'content_outputs_block_sources_writes';
  IF live_digest IS DISTINCT FROM '3c33185a2f0ea45fbb9434c8de7d91e8'
     AND live_digest IS DISTINCT FROM '9cd451581af37b26bfae87e13e4953f8' THEN
    RAISE EXCEPTION 'ENG-892: public.content_outputs_block_sources_writes() is not the version this migration extends (md5 %). Add the lesson_check arms to the live body by hand.', live_digest;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.content_outputs_block_sources_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project convention).
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.research_derived IS TRUE
         OR NEW.sources IS DISTINCT FROM '[]'::jsonb
         OR NEW.content_class IS NOT NULL
         OR NEW.guideline_verdict IS NOT NULL
         OR NEW.guideline_verdict_body_hash IS NOT NULL
         OR NEW.guideline_check IS NOT NULL
         OR NEW.article_requirements_status IS NOT NULL
         OR NEW.article_requirements_check IS NOT NULL
         OR NEW.writing_rule_status IS NOT NULL
         OR NEW.writing_rule_check IS NOT NULL
         OR NEW.lesson_check IS NOT NULL THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/writing_rule_*/lesson_check are server-managed' USING ERRCODE = '42501';
      END IF;
      -- created_at is the grandfather boundary for BOTH the content_class gate and the §15 gate: a
      -- NULL verdict on a row created BEFORE the migration publishes under the legacy path.
      -- created_at is otherwise a plain, client-writable column (DEFAULT now(), GRANT ALL to
      -- authenticated), so a client could INSERT a NULL-verdict row with a BACKDATED created_at and
      -- be grandfathered past the whole gate. Force the trusted server clock on every non-service
      -- INSERT so the grandfather can never be forged. (Overwrite, not reject — a legit client
      -- insert must still succeed; it just can't choose its own timestamp.)
      NEW.created_at := now();
    ELSE
      IF NEW.sources IS DISTINCT FROM OLD.sources
         OR NEW.research_derived IS DISTINCT FROM OLD.research_derived
         OR NEW.content_class IS DISTINCT FROM OLD.content_class
         OR NEW.guideline_verdict IS DISTINCT FROM OLD.guideline_verdict
         OR NEW.guideline_verdict_body_hash IS DISTINCT FROM OLD.guideline_verdict_body_hash
         OR NEW.guideline_check IS DISTINCT FROM OLD.guideline_check
         OR NEW.article_requirements_status IS DISTINCT FROM OLD.article_requirements_status
         OR NEW.article_requirements_check IS DISTINCT FROM OLD.article_requirements_check
         OR NEW.writing_rule_status IS DISTINCT FROM OLD.writing_rule_status
         OR NEW.writing_rule_check IS DISTINCT FROM OLD.writing_rule_check
         -- ENG-892: the lesson check holds the morning plan's unattended approval; the owner may
         -- not clear it.
         OR NEW.lesson_check IS DISTINCT FROM OLD.lesson_check
         -- ...and created_at may not be moved after the fact (re-grandfathering an existing row).
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/writing_rule_*/lesson_check/created_at are server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS content_outputs_block_sources_writes_trg ON public.content_outputs;
CREATE TRIGGER content_outputs_block_sources_writes_trg
  BEFORE INSERT OR UPDATE ON public.content_outputs
  FOR EACH ROW EXECUTE FUNCTION public.content_outputs_block_sources_writes();

-- CREATE OR REPLACE silently re-opens the default EXECUTE grants on a SECURITY DEFINER function
-- (sec-new-01 / AE15); the footer is re-applied on every replace. A trigger function needs no direct
-- EXECUTE grant to fire.
REVOKE EXECUTE ON FUNCTION public.content_outputs_block_sources_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_outputs_block_sources_writes() TO service_role;

COMMIT;
