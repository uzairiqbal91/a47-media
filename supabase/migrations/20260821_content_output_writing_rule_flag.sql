-- ENG-371 — the writing-rule count, per piece. Server-managed, and NOT a gate.
--
-- Plan: docs/plans/2026-08-21-1537-fix-eng371-requirements-check-never-runs-plan.md (U1, KTD1)
--
-- ─── WHY A SECOND ADVISORY PAIR ───
--
-- On 2026-08-20 a live Daman Markets article carried a 28-word sentence against the 20-word cap
-- that workspace had confirmed, and nothing noticed. Two separate gaps: the ENG-326 checker arms
-- only for a workspace whose lens confirmation covers the newer five-control set (almost nobody),
-- and even armed it counts paragraph words and the summary shape — never words per sentence or
-- sentences per paragraph. `article_requirements_status` is NULL on 1,739 of 1,740 current outputs.
--
-- So this pair records a DIFFERENT count, on EVERY confirmation generation: the two caps the
-- enforcement loop already repairs, plus the §9 minimum-independent-sources number that no code has
-- ever read. It is measurement. It runs no repair (the existing enforcement loop makes the one
-- guarded fix attempt) and it refuses nothing.
--
-- ─── APPLY BY HAND, BEFORE MERGING THE CODE ───
--
-- Supabase SQL Editor, prod, before the counter-enabled deploy. That order is the intended one, not
-- a strict requirement: the code tolerates the columns being absent in both directions (the pipeline
-- insert retries without them; the edit route retries without them). The tolerance is a belt for an
-- accidental merge-first window — in that window NO piece gets counted and nobody is told to look,
-- which silently falsifies the week-one success criterion.
--
-- PREREQUISITE: 20260818_content_output_article_requirements_flag.sql MUST already be applied. The
-- CREATE OR REPLACE below carries its article_requirements_* arms (and the guideline_* / sources /
-- content_class / created_at arms those in turn carry), so hand-applying this file to a database
-- missing it would DROP those arms from the guard — a silent security regression, not an error.
-- Probe FIRST:
--   SELECT md5(prosrc) FROM pg_proc WHERE proname = 'content_outputs_block_sources_writes';
-- and confirm it returns f8ca3203617d08e7561a7d2f78c4bba0 (20260818's measured digest) before
-- running this. AFTER applying, the same probe should return 3c33185a2f0ea45fbb9434c8de7d91e8 —
-- measured on a local replay of supabase/baseline + every migration in this directory (2026-08-21).
-- A different digest means the function on that database is not the one in this file.
--
-- Idempotent (ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE + DROP TRIGGER IF EXISTS), so re-running
-- is safe and is the intended way to apply it.
--
-- ─── Columns ───
--
--  * writing_rule_status — text, NULLABLE, NO DEFAULT. One of:
--      'passed'    every rule that was counted came back clean
--      'flagged'   a confirmed rule was breached on the body that SHIPPED; the piece saved anyway
--      'unchecked' a gate fired but the count could not complete (recorded, never dropped)
--    NULL means no gate fired: the workspace confirmed no caps AND carries no confirmed §9 minimum.
--    That is most workspaces and is the normal case.
--
--    DELIBERATELY NOT A CHECK CONSTRAINT, for the reason article_requirements_status is not one:
--    the cost of an unknown future value must land on the READER (which treats anything it does not
--    recognise as "not flagged"), never on the generation insert, which is the path this whole
--    change exists to keep alive.
--
--  * writing_rule_check — jsonb, NULLABLE. The record behind the status:
--      { "status": "flagged",
--        "capsCounted": true,                     -- false ⇒ `violations: []` means NOT COUNTED
--        "violations": [{ "rule": "sentence_length", "measured": 28, "limit": 20,
--                         "text": "<the offending sentence, verbatim>" }],
--        "sourceCount":   1,                      -- distinct registrable domains; §9 gate only
--        "sourceMinimum": 2,                      -- the client's CONFIRMED number; §9 gate only
--        "describesBody": "shipping" | "guideline_repaired" | "unresolved",
--        "failureReason": "<why the count could not run>" | null,
--        "checkedAt": "<iso>" }
--
--    `text` carries the offending span itself rather than an index. ENG-337 is the standing lesson:
--    the ENG-326 repair prompt names a paragraph index the model cannot resolve, so it repairs the
--    wrong paragraph. `capsCounted` exists because an empty violation list is otherwise ambiguous —
--    "clean" and "nobody counted" are the two states this ticket is about telling apart.
--
-- ─── ⚠ THIS PAIR IS NOT A PUBLISH GATE, AND MUST NEVER BECOME ONE (KTD1, R4) ───
--
-- `flagged` means a piece shipped carrying a known breach of a rule its client confirmed. It asks a
-- human to look; it refuses nothing, and there is no clearance path — the flag's only exit is a body
-- edit, which nulls it back to "never counted". So these two columns are read by the content feed
-- and by NOTHING else. They must NOT be added to:
--   * src/lib/social/verify-ownership.ts — either of its gate-read select lists,
--   * the publish route's select,
--   * the `gateReadFiles` list in src/lib/automation/__tests__/pipeline-content-class.test.ts.
-- `content_class` and `guideline_verdict` carry the OPPOSITE instruction ("every gate-read select
-- MUST name it"), and a sweep that treats them alike would convert a request for attention into an
-- unclearable publish block. The ENG-326 precedent is the standing evidence: on 2026-08-17 a length
-- arm that REFUSED destroyed three of Daman's articles in thirteen minutes.
--
-- ─── Why extend the EXISTING trigger, not add a second ───
--
-- Same server-managed shape and same threat model as the six columns already guarded:
-- `content_outputs_update_own` grants the run's own publisher a direct UPDATE over PostgREST, so an
-- unguarded column can be set by anyone who owns the row — and a client who could set their own
-- `writing_rule_status` to 'passed' would erase the one signal asking an operator to look. One
-- trigger, more arms — never a second trigger racing the first.
--
-- `auth.role() IS NOT NULL` keeps direct SQL / hand-run migrations working (no JWT → exempt);
-- service_role is exempt (the pipeline and the edit route both run service-role). RLS still confines
-- all of this to the actor's OWN rows.

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS writing_rule_status text;

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS writing_rule_check jsonb;

COMMENT ON COLUMN public.content_outputs.writing_rule_status IS
  'ENG-371 writing-rule count outcome, server-managed. passed | flagged | unchecked; NULL means no '
  'rule was confirmed for the workspace, so nothing was counted. ADVISORY ONLY — read by the '
  'content feed and by NOTHING that gates publishing. Never add it to a gate-read select: flagged '
  'asks a human to look at a piece that shipped, and there is no clearance path that could unblock '
  'it. A refusing length arm destroyed three client articles on 2026-08-17 (ENG-326).';

COMMENT ON COLUMN public.content_outputs.writing_rule_check IS
  'ENG-371 record beside the status: each breached rule with the value MEASURED, the client-'
  'confirmed limit, and the OFFENDING TEXT itself (an index alone is not findable — ENG-337); the '
  'independent-source count against the client-confirmed §9 minimum; capsCounted, without which an '
  'empty violation list cannot be told apart from a count that never ran; and which body the record '
  'describes, since the §15 repair can replace the prose after the writer returns.';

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
         OR NEW.writing_rule_check IS NOT NULL THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/writing_rule_* are server-managed' USING ERRCODE = '42501';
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
         -- ...and created_at may not be moved after the fact (re-grandfathering an existing row).
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/writing_rule_*/created_at are server-managed' USING ERRCODE = '42501';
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

-- sec-new-01 / AE15: a SECURITY DEFINER function is EXECUTE-granted to PUBLIC/anon/authenticated by
-- default on this project (ALTER DEFAULT PRIVILEGES FOR ROLE postgres), and CREATE OR REPLACE above
-- SILENTLY RE-OPENS those grants — so the footer must be re-applied on every replace, not just at
-- first creation. `REVOKE … FROM PUBLIC` alone is insufficient; lock it to service_role. Required by
-- the blanket-REVOKE probe + the rls-smoke integration test. (A trigger function does not need a
-- direct EXECUTE grant to fire, so this does not affect the guard.)
REVOKE EXECUTE ON FUNCTION public.content_outputs_block_sources_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_outputs_block_sources_writes() TO service_role;
