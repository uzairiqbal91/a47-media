-- §15 compliance enforcement (U5 / R12, R16) — the per-piece verdict the publish gate reads.
--
-- Plan: docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md (U5, KTD1,
-- KTD10, KTD11, KTD13)
--
-- PREREQUISITE: 20260721_add_content_output_sources.sql AND 20260724_add_content_output_class.sql
-- MUST run first. The CREATE OR REPLACE function body below carries their sources /
-- research_derived / content_class / created_at arms; hand-applying this file alone to a database
-- missing either sibling fails at apply time (undefined column) rather than silently at runtime.
--
-- APPLY TO PROD BY HAND (Supabase SQL Editor) BEFORE the U4 code deploy that writes these columns.
-- Idempotent (ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE + DROP TRIGGER IF EXISTS), so re-running
-- is safe and is the intended way to apply it. Probe pg_proc.prosrc after applying rather than
-- trusting an applied-claim:
--   SELECT md5(prosrc) FROM pg_proc WHERE proname = 'content_outputs_block_sources_writes';
--
-- ─── WHY A COLUMN AND NOT A review_status VALUE (KTD1) ───
--
-- blockedByApprovalGate clears unconditionally once a piece is `approved` or `published`
-- (src/lib/social/verify-ownership.ts). A verdict carried in that field would be ERASED by an
-- unrelated editorial approval — the gate would report "approved" and the §15 refusal would be
-- gone, with no trace that it ever existed.
--
-- ─── Columns ───
--
--  * guideline_verdict — text, NULLABLE, NO DEFAULT. One of:
--      'compliant'              the judge read the piece and found no strict violation
--      'violated'              a strict violation stands after the one repair attempt → REFUSES
--      'judge_failed'          throw, timeout, or unparseable verdict → publishes (KTD7)
--      'not_applicable'        the client states no strict §15 rules → publishes
--      'stale_after_violation' the body was edited while `violated` → still REFUSES (KTD8)
--
--    Deliberately NOT a CHECK constraint enum. `runs.status` has no CHECK and that is a known
--    defect, but here the cost lands the other way: the gate refuses anything it does not
--    recognise as publishable, so an unknown value fails CLOSED in code. A CHECK would instead
--    turn a future value into a 500 on the generation write — an outage on the path R7 says must
--    never end a run. Deliberately nullable with no default: a pre-migration row and a fresh
--    client INSERT both read NULL, and the U6 gate TIME-BOUNDS that grandfather against this
--    migration's timestamp exactly as content_class does. Encoding the grandfather as a column
--    DEFAULT would fail open — every new row would be born "legacy".
--
--  * guideline_verdict_body_hash — text, NULLABLE. sha256 hex over `${output_id}\n${judged body}`,
--    the SAME digest claimCheckBodyHash computes, so the clearance and the gate agree by
--    construction rather than by two implementations staying in step.
--
--    THIS IS WHAT MAKES THE VERDICT A PROPERTY OF THE TEXT (KTD13). content_outputs_update_own
--    grants the run's own publisher a direct UPDATE over PostgREST, so patching the two edit
--    routes could never bind a verdict to a body — an owner can swap the text and keep a
--    `compliant` verdict. The gate honours a verdict only while it still hash-matches the current
--    body, which is a data property no un-patched write path can route around.
--
--  * guideline_check — jsonb, NULLABLE. The diagnostic record beside the verdict:
--      { "final":            <RedLineCheckRecord>,
--        "pre_repair":       <RedLineCheckRecord | null>,   -- KTD10, never overwritten
--        "repair":           { "attempted": bool, "accepted": bool,
--                              "mismatches": [{arm, detail}],
--                              "refused_candidate": "<text>" | null,   -- KTD11
--                              "outcome": "accepted"|"fidelity_refused"|"truncated"|"failed" },
--        "unenforced_countable": ["<line>", ...],           -- R2
--        "judged_at": "<iso>" }
--
--    KTD10: the PRE-REPAIR verdict is never overwritten. Judge verdicts are not deterministic at
--    temperature 0, so a piece can flip on noise alone; keeping both makes a noise flip visible
--    instead of laundering it into a pass. KTD11: a refused repair stores the REFUSED CANDIDATE,
--    not just a reason code — without the rejected text, "the judge is over-firing" and "the
--    writer is genuinely violating" stay equally consistent with everything on disk.
--
-- ─── Why extend the EXISTING trigger, not add a second ───
--
-- Same server-managed shape and same threat model as sources / research_derived / content_class:
-- the run's own publisher can UPDATE these rows directly via PostgREST under
-- content_outputs_update_own. One trigger, more arms — never a second trigger racing the first.
--
-- ─── Verb coverage (why the two arms differ) ───
--  * INSERT arm rejects a non-NULL value on any of the three: a client-scoped INSERT may only use
--    the column default (NULL). Any explicit verdict on a fresh client row is forgery — the ONLY
--    writer is the service-role pipeline (exempt below).
--  * UPDATE arm rejects IS DISTINCT FROM OLD on all three: value-aware, so it blocks BOTH
--    re-labelling a piece (violated → compliant to dodge the gate) AND clearing an assigned
--    verdict back to NULL, which would re-grandfather it. IS DISTINCT FROM is NULL-safe, so
--    clearing-to-NULL is caught where a plain <> would let it through.
--  Mirrors docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md.
--
-- `auth.role() IS NOT NULL` keeps direct SQL / hand-run migrations working (no JWT → exempt);
-- service_role is exempt (the pipeline). RLS still confines all of this to the actor's OWN rows.

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS guideline_verdict text;

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS guideline_verdict_body_hash text;

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS guideline_check jsonb;

COMMENT ON COLUMN public.content_outputs.guideline_verdict IS
  'Section-15 compliance verdict, server-managed. compliant | violated | judge_failed | '
  'not_applicable | stale_after_violation. `violated` and `stale_after_violation` REFUSE at every '
  'publish surface; a NULL publishes only for rows created before the 2026-08-17 migration.';

COMMENT ON COLUMN public.content_outputs.guideline_verdict_body_hash IS
  'sha256 hex over "<content_output_id>\nJUDGED BODY" — the same digest claimCheckBodyHash '
  'computes. The publish gate honours guideline_verdict only while this still matches the current '
  'body, which is what binds a verdict to the text it judged (KTD13).';

COMMENT ON COLUMN public.content_outputs.guideline_check IS
  'Diagnostic record beside the verdict: the final and the never-overwritten PRE-REPAIR judge '
  'records (KTD10), the repair outcome with its fidelity mismatches and the refused candidate '
  '(KTD11), and the countable §15 lines named as unenforced (R2).';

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
         OR NEW.guideline_check IS NOT NULL THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_* are server-managed' USING ERRCODE = '42501';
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
         -- ...and created_at may not be moved after the fact (re-grandfathering an existing row).
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/created_at are server-managed' USING ERRCODE = '42501';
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
