-- Research-source provenance on agent content: persist the research sources on the produced
-- artifact + make them server-managed (tamper-proof), so the publish gate can trust them.
--
-- Plan: docs/plans/2026-07-21-001-feat-research-source-provenance-plan.md
--
-- APPLY TO PROD BY HAND (Ken, Supabase SQL Editor) BEFORE the code deploy that reads/writes these
-- columns. This file is the record + hand-apply source; it also auto-applies in the integration
-- harness + CI fresh-replay. Idempotent (ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE + DROP TRIGGER
-- IF EXISTS), so re-running is safe and is the intended way to apply it.
--
-- ─── Columns ───
--  * sources           — jsonb array of {url, title, source_name, published_date?} copied from the
--                        run's research article (news.sources) at generation time. '[]' when the
--                        backing article carried no cited sources (editorial feed / user topic).
--  * research_derived  — the publish-gate signal: TRUE when the produced piece is backed by cited
--                        research sources (sources non-empty at write). A research-derived piece may
--                        not publish without its sources riding in the caption/body; source-less
--                        creative/user-fact content publishes freely.

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS research_derived boolean NOT NULL DEFAULT false;

-- ─── Why a trigger (not a column REVOKE) ───
--
-- content_outputs carries `GRANT ALL TO authenticated` + a FOR-UPDATE `content_outputs_update_own`
-- RLS policy, so a workspace's own creator can UPDATE these rows directly via PostgREST. A
-- column-level REVOKE does nothing against a table-wide grant (verified for the sibling
-- client_workspaces / agent_conversations cases). Without this guard a client could
-- `UPDATE … SET research_derived = false` (or clear `sources`) to slip a research-derived piece past
-- the publish gate. So mirror the repo's server-managed-column pattern: a BEFORE INSERT OR UPDATE
-- trigger that rejects a write of the guarded columns unless the writer is service-role.
--
-- ─── Why an INSERT arm ───
--  * The ONLY writer of these columns is the service-role generation pipeline (generateContentForRun
--    + the agent video path), which is exempt (auth.role()='service_role'). A user-scoped INSERT
--    (content_outputs_insert_own) must carry NO provenance — a fresh client row may only use the
--    column defaults ('[]' / false). Supplying either is forgery → reject.
--  * UPDATE arm is value-aware (IS DISTINCT FROM) so it blocks BOTH tampering the sources and
--    clearing research_derived to false — the exact gate bypass.
--
-- `auth.role() IS NOT NULL` keeps direct SQL / hand-run migrations working (no JWT → exempt). RLS
-- still confines all of this to the actor's OWN workspace rows — this is own-row tampering defence
-- (protecting the integrity of the publish gate), not a cross-tenant fix; no billing impact.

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
      IF NEW.research_derived IS TRUE OR NEW.sources IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'sources/research_derived are server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.sources IS DISTINCT FROM OLD.sources
         OR NEW.research_derived IS DISTINCT FROM OLD.research_derived THEN
        RAISE EXCEPTION 'sources/research_derived are server-managed' USING ERRCODE = '42501';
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

-- sec-new-01 / AE15: a SECURITY DEFINER function is EXECUTE-granted to PUBLIC by default on this
-- project (ALTER DEFAULT PRIVILEGES), and `REVOKE … FROM PUBLIC` alone is insufficient. Lock it to
-- service_role — required by the blanket-REVOKE probe + the rls-smoke integration test. (A trigger
-- function does not need a direct EXECUTE grant to fire, so this does not affect the guard.)
REVOKE EXECUTE ON FUNCTION public.content_outputs_block_sources_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_outputs_block_sources_writes() TO service_role;
