-- Content class on agent content: persist what a produced piece EXPECTS of itself (creative /
-- factual / factual_unverified) as a server-managed column, so the publish gate can key off the
-- class rather than a search-steerable signal (source-array length / research_derived).
--
-- Plan: docs/plans/2026-07-23-001-feat-source-verification-plan.md (### U4.)
--
-- PREREQUISITE: 20260721_add_content_output_sources.sql MUST run first. The CREATE OR REPLACE
-- function body below references NEW.sources / NEW.research_derived (the sources arm), which only
-- exist once 20260721 has added those columns; hand-applying this file alone to a DB missing the
-- sibling migration fails at apply time (undefined column) rather than silently at runtime.
--
-- APPLY TO PROD BY HAND (Ken, Supabase SQL Editor) BEFORE the U5 code deploy that writes this
-- column. This file is the record + hand-apply source; it also auto-applies in the integration
-- harness + CI fresh-replay. Idempotent (ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE + DROP TRIGGER
-- IF EXISTS), so re-running is safe and is the intended way to apply it. Probe pg_proc.prosrc after
-- applying rather than trusting an applied-claim.
--
-- ─── Column ───
--  * content_class — text, NULLABLE, NO DEFAULT. Set at generation time by the service-role
--                    pipeline to one of: 'creative' (source-less user/creative content, publishes
--                    freely), 'factual' (backed by surviving cited sources), 'factual_unverified'
--                    (research ran but every candidate source was judged away — must NOT publish).
--
--    Deliberately nullable with no default: a pre-migration row and a legitimate fresh client
--    INSERT both read NULL. The grandfather that makes NULL safe is TIME-BOUNDED IN THE U7 GATE
--    CODE against this migration's timestamp — NOT in this DDL (see KTD6). A client CAN insert a
--    NULL-class row through PostgREST; the gate treats a post-migration NULL as unverified and
--    refuses it, and only reads NULL as "legacy, publishes" for rows created before the migration.
--    Encoding the grandfather as a column DEFAULT would fail open — every new client row would be
--    born "legacy." So the column carries no default and the guard below only stops a client
--    MINTING a non-NULL class; it does not (and cannot) stop a client writing NULL.
--
-- ─── Why extend the EXISTING trigger, not add a second ───
--
-- content_outputs already carries content_outputs_block_sources_writes() (20260721), a BEFORE
-- INSERT OR UPDATE guard over sources/research_derived. content_class is the same server-managed
-- shape and the same threat model (the run's own publisher can UPDATE these rows directly via
-- PostgREST under content_outputs_update_own / _insert_own), so it belongs in the SAME function —
-- one trigger, both arms — rather than a second trigger racing the first. CREATE OR REPLACE the
-- function to ADD content_class coverage while keeping the sources/research_derived checks intact.
--
-- ─── Verb coverage (why the two arms differ) ───
--  * INSERT arm rejects NEW.content_class IS NOT NULL: a client-scoped INSERT may only use the
--    column default (NULL). Any explicit class on a fresh client row is forgery — the ONLY writer
--    of a non-NULL class is the service-role pipeline (exempt below). Rejecting non-NULL (rather
--    than IS DISTINCT FROM a default) is correct because there is no non-NULL default to compare to.
--  * UPDATE arm rejects NEW.content_class IS DISTINCT FROM OLD.content_class: value-aware so it
--    blocks BOTH re-labelling a piece (e.g. factual_unverified → creative to dodge the gate) AND
--    clearing an assigned class back to NULL (which would re-grandfather it). IS DISTINCT FROM is
--    NULL-safe, so clearing-to-NULL is caught where a plain <> would let it through.
--  Mirrors the verb-coverage rule in
--  docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md.
--
-- `auth.role() IS NOT NULL` keeps direct SQL / hand-run migrations working (no JWT → exempt);
-- service_role is exempt (the pipeline). RLS still confines all of this to the actor's OWN rows —
-- this is own-row tampering defence protecting the publish gate's integrity, not a cross-tenant fix.

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS content_class text;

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
         OR NEW.content_class IS NOT NULL THEN
        RAISE EXCEPTION 'sources/research_derived/content_class are server-managed' USING ERRCODE = '42501';
      END IF;
      -- created_at is the U7 grandfather boundary: a NULL content_class on a row created BEFORE the
      -- migration publishes under the legacy path. created_at is otherwise a plain, client-writable
      -- column (DEFAULT now(), GRANT ALL to authenticated), so a client could INSERT a NULL-class row
      -- with a BACKDATED created_at and be grandfathered past the whole gate. Force the trusted server
      -- clock on every non-service INSERT so the grandfather can never be forged. (Overwrite, not
      -- reject — a legit client insert must still succeed; it just can't choose its own timestamp.)
      NEW.created_at := now();
    ELSE
      IF NEW.sources IS DISTINCT FROM OLD.sources
         OR NEW.research_derived IS DISTINCT FROM OLD.research_derived
         OR NEW.content_class IS DISTINCT FROM OLD.content_class
         -- ...and created_at may not be moved after the fact (re-grandfathering an existing row).
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/created_at are server-managed' USING ERRCODE = '42501';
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
