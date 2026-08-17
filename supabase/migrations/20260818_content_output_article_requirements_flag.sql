-- ENG-326 — the article-requirements outcome, per piece. Server-managed, and NOT a gate.
--
-- Plan: docs/plans/2026-08-17-2334-fix-requirements-repair-never-discards-plan.md (U2, KD2, KTD2,
-- KTD3)
--
-- PREREQUISITE: 20260817_content_output_guideline_verdict.sql MUST already be applied. The
-- CREATE OR REPLACE below carries its guideline_* arms (and the 20260721 sources / 20260724
-- content_class / created_at arms it in turn carries), so hand-applying this file to a database
-- missing it would DROP those arms from the guard — a silent security regression, not an error.
-- Probe first:
--   SELECT md5(prosrc) FROM pg_proc WHERE proname = 'content_outputs_block_sources_writes';
-- and confirm the body contains `guideline_verdict` before running this. AFTER applying, the same
-- probe should return f8ca3203617d08e7561a7d2f78c4bba0 — measured on a local replay of
-- supabase/baseline + every migration in this directory (2026-08-18). A different digest means the
-- function on that database is not the one in this file.
--
-- APPLY TO PROD BY HAND (Supabase SQL Editor) BEFORE merging the code that writes these columns.
-- That is the recommended order, not a requirement: the code tolerates the columns being absent in
-- both directions (KTD4 — the pipeline insert retries without them, the content feed retries with
-- the legacy select). The tolerance is the belt for an accidental merge-first window; it is not the
-- intended path, because in that window no piece gets a flag and nobody is told to look.
--
-- Idempotent (ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE + DROP TRIGGER IF EXISTS), so re-running
-- is safe and is the intended way to apply it.
--
-- ─── WHY THE INCIDENT NEEDED A COLUMN AT ALL ───
--
-- On 2026-08-17, confirming Daman Markets' writing constraints armed a structure checker that had
-- never run for them. Their house style exceeds the paragraph cap they had just confirmed, so every
-- generation entered the repair loop, the repair reworded the prose, the fidelity comparator
-- demanded the same words, and the mismatch THREW — three finished articles were destroyed in
-- thirteen minutes with nothing saved. The arm now saves the original body and records what
-- happened here instead.
--
-- ─── Columns ───
--
--  * article_requirements_status — text, NULLABLE, NO DEFAULT. One of:
--      'passed'         every confirmed rule satisfied first time
--      'repaired'       one repair attempt fixed it and survived every acceptance arm
--      'repair_failed'  the repair was refused; THE ORIGINAL BODY SHIPPED, violations intact
--      'unchecked'      nothing could be checked (no resolvable body, or the arm itself failed)
--    NULL means the arm never ran: an unarmed or legacy client, which is every client today.
--
--    DELIBERATELY NOT A CHECK CONSTRAINT. The cost of an unknown future value must land on the
--    READER, not on the WRITE: everything that reads this treats an unrecognised value as "not
--    flagged", whereas a CHECK would turn a new status into a 500 on the generation insert — an
--    outage on the exact path this whole change exists to keep alive. (`guideline_verdict` is
--    unconstrained for the same reason; there, an unknown value fails closed at the gate. Here
--    there is no gate — see below.)
--
--  * article_requirements_check — jsonb, NULLABLE. The record behind the status:
--      { "status": "repair_failed",
--        "initialViolations":   [{ "code": "paragraph_words", "index": 0, "actual": 46, "max": 45 }],
--        "remainingViolations": [ … ],           -- on the body the status describes
--        "refusedBy":           ["fidelity"],    -- which acceptance arm refused, never inferred
--        "repairFinishReason":  "stop" | "length" | null,
--        "refusedCandidate":    "<the refused repair text>" | null,
--        "failureReason":       "<why the arm could not check>" | null,
--        "describesBody":       "original" | "repaired" | "guideline_repaired" | "unresolved",
--        "checkedAt":           "<iso>" }
--
--    `refusedCandidate` is the field that makes the next argument about this arm winnable. Without
--    the rejected text on disk, "the comparator over-fires" and "the writer genuinely violates the
--    rule" stay equally consistent with everything stored — the same rule §15's guideline_check
--    follows (KTD11 there, KTD2 here). `describesBody` exists because the §15 repair can replace the
--    body AFTER this status is stamped; a stamp that did not say which prose it was about would
--    silently describe text that never shipped.
--
-- ─── ⚠ THIS PAIR IS NOT A PUBLISH GATE, AND MUST NEVER BECOME ONE (KTD3, R8) ───
--
-- `repair_failed` means a piece shipped with a known structure violation. It asks a human to look;
-- it refuses nothing. So these two columns are read by the content feed ONLY. They must NOT be
-- added to:
--   * src/lib/social/verify-ownership.ts — either of its gate-read select lists,
--   * the publish route's select,
--   * the `gateReadFiles` list in src/lib/automation/__tests__/pipeline-content-class.test.ts.
-- `content_class` and `guideline_verdict` carry the opposite instruction ("every gate-read select
-- MUST name it"), and a sweep that treats all four alike would convert a request for attention into
-- an unclearable publish block — there is no clearance path for this flag, by design.
--
-- ─── Why extend the EXISTING trigger, not add a second ───
--
-- Same server-managed shape and same threat model as sources / research_derived / content_class /
-- guideline_*: `content_outputs_update_own` grants the run's own publisher a direct UPDATE over
-- PostgREST, so an unguarded column can be set by anyone who owns the row. One trigger, more arms —
-- never a second trigger racing the first.
--
-- ─── Verb coverage (why the two arms differ) ───
--  * INSERT arm rejects a non-NULL value: a client-scoped INSERT may only use the column default
--    (NULL). The ONLY writer is the service-role pipeline (exempt below).
--  * UPDATE arm rejects IS DISTINCT FROM OLD: value-aware, so it blocks both re-labelling a flagged
--    piece as `passed` and clearing the flag to NULL. IS DISTINCT FROM is NULL-safe, so
--    clearing-to-NULL is caught where a plain <> would let it through. Clearing IS legitimate when
--    the body is edited (KTD9) — and that path runs service-role, which is exempt, so the guard does
--    not need (and must not have) a carve-out for it.
--  Mirrors docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md.
--
-- `auth.role() IS NOT NULL` keeps direct SQL / hand-run migrations working (no JWT → exempt);
-- service_role is exempt (the pipeline). RLS still confines all of this to the actor's OWN rows.

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS article_requirements_status text;

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS article_requirements_check jsonb;

COMMENT ON COLUMN public.content_outputs.article_requirements_status IS
  'ENG-326 article-requirements outcome, server-managed. passed | repaired | repair_failed | '
  'unchecked; NULL means the arm never ran (unarmed or legacy client). ADVISORY ONLY — read by the '
  'content feed badge and filter, and by NOTHING that gates publishing. Never add it to a '
  'gate-read select: repair_failed asks a human to look at a piece that shipped, and there is no '
  'clearance path that could unblock it.';

COMMENT ON COLUMN public.content_outputs.article_requirements_check IS
  'ENG-326 diagnostic record beside the status: the initial and remaining violations, which '
  'acceptance arm refused the repair, the repair finish reason, the REFUSED CANDIDATE TEXT (without '
  'it, "the comparator over-fires" and "the writer genuinely violates" are indistinguishable on '
  'disk), and which body the status describes (the §15 repair can replace it afterwards).';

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
         OR NEW.article_requirements_check IS NOT NULL THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_* are server-managed' USING ERRCODE = '42501';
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
         -- ...and created_at may not be moved after the fact (re-grandfathering an existing row).
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/created_at are server-managed' USING ERRCODE = '42501';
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
