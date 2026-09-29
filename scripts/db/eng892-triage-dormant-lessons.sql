-- ENG-892 — one-off triage of the dormant PROPOSED lessons in three workspaces. NOT a migration.
--
-- Before ENG-892 a rejection produced a `proposed` rule that did nothing until staff approved it.
-- Nobody did for these three clients, so 40 rules sit dormant:
--   Aurum Story / Stephanie   00ce618a-b94b-41bc-8e8e-6f45f43323ed   (14)
--   A47 social posts          000a2bb7-53e9-43e1-beb5-c711b05e1ef9   (25)
--   Asad vs. The Algorithm    1b760078-5aa2-40a7-82a4-c2486582ca98   (1)
--
-- What it does, per proposed row, in this order:
--   1. DISMISS a lesson that bans a whole format the reviewer never banned — the Aurum distillation
--      "Never generate carousel format content; produce only standard article text…" (from
--      "complete generation failure") and A47's "…do not convert to carousel format". The same rule
--      the app's `bansWholeFormat` guard now applies to every new lesson.
--   2. REPAIR a rule the old 200-character cap cut mid-word: the broken last word is dropped, so no
--      half-word is ever activated. (Never replaced with the reviewer's raw words: these reviewers
--      are staff, and a client reads the lesson text — the raw reason stays staff-only.)
--   3. TAG targets by the same keyword rules the app's loader uses. It writes NO `check_spec`: the
--      app infers each lesson's bans with its full rules (a quantity or a qualifier is a limit, "don't
--      forget hashtags" is a requirement), and scripts/eng892-store-lesson-inference.ts stores them
--      once — SQL would only approximate them.
--   4. DISMISS a proposed lesson whose exact text is already active, or repeats another proposed one
--      (the newest is kept) — the unique active-lesson key would refuse activating both.
--   5. ACTIVATE the rest — the owner's decision: every rejection teaches, effective immediately.
--      Undo stays one click in Agent Config → Lessons from rejections.
-- Every change appends a `{"triage": "ENG-892", ...}` entry to the row's `evidence`.
--
-- PREREQUISITE: supabase/migrations/20260929_01_rejection_lessons.sql applied (the guard refuses
-- otherwise). IDEMPOTENT: every write is limited to `status = 'proposed'` rows of these three
-- workspaces, and nothing it writes is `proposed`, so a second run changes nothing.
--
-- HOW TO RUN (one psql session — the guard is a session-temporary function): create the function,
-- run STEP 0 and read it (40 rows; eyeball every `dismiss`). Then run STEP 1. It ENDS IN ROLLBACK BY
-- DEFAULT: read STEP 2's post-check output, and only then change the last statement from ROLLBACK
-- to COMMIT and run the file again.

-- ─── The guard, once, as a session-temporary function (dropped with the session) ────────────────
-- The same rule as the app's `bansWholeFormat` (src/lib/learning/propose-rule.ts): a lesson that
-- bans a whole format, where the reviewer did not ban THAT format. "Photo-led, not infographic"
-- does not license "do not convert to carousel format".

CREATE OR REPLACE FUNCTION pg_temp.eng892_bans_whole_format(rule text, reason text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT (rule ~* '\m(produce|generate|create|output|deliver|write)\s+only\M|\monly\s+(standard\s+)?(article|text)\M'
          AND COALESCE(reason, '') !~* '\m(produce|generate|create|output|deliver|write)\s+only\M|\monly\s+(standard\s+)?(article|text)\M')
      OR EXISTS (
           SELECT 1
             FROM unnest(ARRAY['carousel', 'video', 'article', 'graphic', 'infographic', 'reel']) AS f(noun)
            WHERE rule ~* ('\m(never|do not|don''t|avoid|stop|no longer|not)\M.{0,40}'
                           || '\m(generat|produc|creat|mak|convert|output|deliver|publish|us)\w*.{0,40}'
                           || '\m' || f.noun || 's?\M(\s+(format|content|posts?)){0,2}\s*([.;,)]|$|\munless\M|\mat all\M|\mexcept\M)')
              AND COALESCE(reason, '') !~* ('\m(no|never|don''t|do not|stop|not|no more)\M.{0,40}\m' || f.noun || 's?\M')
         )
$fn$;

-- ─── STEP 0 — preview (read-only) ────────────────────────────────────────────────────────────────

WITH scope AS (
  SELECT r.*
    FROM public.workspace_learning_rules r
   WHERE r.client_workspace_id IN (
           '00ce618a-b94b-41bc-8e8e-6f45f43323ed',
           '000a2bb7-53e9-43e1-beb5-c711b05e1ef9',
           '1b760078-5aa2-40a7-82a4-c2486582ca98')
     AND r.status = 'proposed'
)
SELECT client_workspace_id,
       id,
       CASE
         WHEN pg_temp.eng892_bans_whole_format(rule_text, origin_reason)
           THEN 'dismiss: bans a whole format the reviewer never banned'
         WHEN length(rule_text) = 200 AND rule_text !~ '[.!?)"''’]$' AND origin_reason IS NOT NULL
           THEN 'activate (repaired: the half-word the old cap left is dropped)'
         ELSE 'activate'
       END AS verdict,
       rule_text,
       left(origin_reason, 200) AS origin_reason
  FROM scope
 ORDER BY client_workspace_id, created_at;

-- ─── STEP 1 — triage (one transaction) ───────────────────────────────────────────────────────────

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'workspace_learning_rules' AND column_name = 'targets'
  ) THEN
    RAISE EXCEPTION 'Apply supabase/migrations/20260929_01_rejection_lessons.sql first';
  END IF;
END $$;

CREATE TEMP TABLE eng892_scope ON COMMIT DROP AS
SELECT r.id
  FROM public.workspace_learning_rules r
 WHERE r.client_workspace_id IN (
         '00ce618a-b94b-41bc-8e8e-6f45f43323ed',
         '000a2bb7-53e9-43e1-beb5-c711b05e1ef9',
         '1b760078-5aa2-40a7-82a4-c2486582ca98')
   AND r.status = 'proposed';

-- 1. Dismiss whole-format bans the reviewer never asked for.
UPDATE public.workspace_learning_rules r
   SET status = 'dismissed',
       resolved_at = now(),
       resolved_by = NULL,
       evidence = r.evidence || jsonb_build_array(jsonb_build_object(
         'triage', 'ENG-892', 'verdict', 'dismissed: bans a whole format the reviewer never banned', 'at', now()))
 WHERE r.id IN (SELECT id FROM eng892_scope)
   AND r.status = 'proposed'
   AND pg_temp.eng892_bans_whole_format(r.rule_text, r.origin_reason);

-- 2. Repair rules the old cap cut mid-word: drop the broken last word (and any trailing comma or
--    dash), the same repair the app's loader applies when it reads such a row.
UPDATE public.workspace_learning_rules r
   SET rule_text = regexp_replace(regexp_replace(r.rule_text, '\s+\S*$', ''), '[\s,;:–—-]+$', ''),
       -- rule_key is written by whoever writes rule_text (a plain column since ENG-892 round 3).
       rule_key = btrim(regexp_replace(lower(regexp_replace(regexp_replace(r.rule_text, '\s+\S*$', ''), '[\s,;:–—-]+$', '')), '[^[:alnum:]]+', ' ', 'g')),
       evidence = r.evidence || jsonb_build_array(jsonb_build_object(
         'triage', 'ENG-892', 'verdict', 'repaired: the 200-character rule was cut mid-word', 'at', now()))
 WHERE r.id IN (SELECT id FROM eng892_scope)
   AND r.status = 'proposed'
   AND length(r.rule_text) = 200
   AND r.rule_text !~ '[.!?)"''’]$';

-- 2b. A row written after the migration by pre-ENG-892 code has no key yet: give it one, so step 4
--     compares texts, never NULLs.
UPDATE public.workspace_learning_rules r
   SET rule_key = btrim(regexp_replace(lower(r.rule_text), '[^[:alnum:]]+', ' ', 'g'))
 WHERE r.id IN (SELECT id FROM eng892_scope)
   AND r.rule_key IS NULL;

-- 3. Targets, by the loader's own keyword rules (src/lib/learning/lessons.ts). No check_spec: the
--    app infers the bans with its full rules, and scripts/eng892-store-lesson-inference.ts stores
--    them once.
UPDATE public.workspace_learning_rules r
   SET targets = COALESCE(NULLIF(array_remove(ARRAY[
         CASE WHEN r.rule_text ~* '\m(captions?|hashtags?)\M' THEN 'caption' END,
         CASE WHEN r.rule_text ~* '\m(fonts?|typefaces?|typography|colou?rs?|palette|photos?|photograph\w*|images?|pictures?|imagery|layout|design|templates?|full[- ]bleed|infographics?|illustrat\w*|visual\w*|backgrounds?|composition|logos?)\M' THEN 'visual' END,
         CASE WHEN r.rule_text ~* '\m(sources?|sourced|sourcing|cite|cited|citations?|attribut\w*)\M' THEN 'sourcing' END,
         CASE WHEN r.rule_text ~* '\m(topics?|beats?|story selection|angles?|off[- ]topic|newsworth\w*)\M' THEN 'topic' END,
         CASE WHEN r.rule_text ~* '\m(formats?|slide count|number of slides|videos?|reels?|word count)\M' THEN 'format' END
       ]::text[], NULL), '{}'::text[]), ARRAY['copy']::text[])
 WHERE r.id IN (SELECT id FROM eng892_scope)
   AND r.status = 'proposed'
   AND r.targets = '{}'::text[];

-- 4. A proposed lesson that is already active word for word, or repeats another proposed one, is
--    dismissed (the newest proposed copy is the one kept).
WITH keyed AS (
  SELECT r.id, r.client_workspace_id, r.rule_key,
         row_number() OVER (PARTITION BY r.client_workspace_id, r.rule_key ORDER BY r.created_at DESC, r.id) AS rn
    FROM public.workspace_learning_rules r
   WHERE r.id IN (SELECT id FROM eng892_scope)
     AND r.status = 'proposed'
)
UPDATE public.workspace_learning_rules r
   SET status = 'dismissed',
       resolved_at = now(),
       resolved_by = NULL,
       evidence = r.evidence || jsonb_build_array(jsonb_build_object(
         'triage', 'ENG-892', 'verdict', 'dismissed: repeats a lesson already kept', 'at', now()))
  FROM keyed k
 WHERE r.id = k.id
   AND (k.rn > 1 OR EXISTS (
         SELECT 1 FROM public.workspace_learning_rules a
          WHERE a.client_workspace_id = k.client_workspace_id
            AND a.rule_key = k.rule_key
            AND a.status = 'applied'));

-- 5. Activate everything left. A person's decision is recorded as nobody's: the triage decided.
UPDATE public.workspace_learning_rules r
   SET status = 'applied',
       resolved_at = now(),
       resolved_by = NULL,
       last_seen_at = GREATEST(r.last_seen_at, r.created_at),
       evidence = r.evidence || jsonb_build_array(jsonb_build_object(
         'triage', 'ENG-892', 'verdict', 'activated', 'at', now()))
 WHERE r.id IN (SELECT id FROM eng892_scope)
   AND r.status = 'proposed';

-- ─── STEP 2 — post-check (inside the transaction) ────────────────────────────────────────────────
-- Expect: no `proposed` rows left in the three workspaces; every `dismissed` row reads as a format
-- ban; every `applied` row has non-empty targets and no rule_text cut mid-word.

SELECT r.client_workspace_id, r.status, count(*) AS n
  FROM public.workspace_learning_rules r
 WHERE r.id IN (SELECT id FROM eng892_scope)
 GROUP BY 1, 2
 ORDER BY 1, 2;

SELECT r.client_workspace_id, r.status, r.targets, r.rule_text
  FROM public.workspace_learning_rules r
 WHERE r.id IN (SELECT id FROM eng892_scope)
 ORDER BY r.client_workspace_id, r.status, r.created_at;

-- ⚠ ROLLBACK BY DEFAULT. After reading the two post-check results above, change this ONE line to
-- COMMIT and run the file again. Nothing is changed until then.
ROLLBACK;
-- The consolidated sheet for each workspace is rebuilt the next time a lesson there is added or
-- undone; until then the loader shortens every lesson to fit rather than dropping any.
