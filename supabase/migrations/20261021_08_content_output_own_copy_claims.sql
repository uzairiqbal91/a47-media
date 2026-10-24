-- ENG-1528 — the figures a piece written from a client's idea could not be backed on.
--
-- A script made from an idea on the knowledge shelf (`idea_id`) has no news research behind it: every
-- figure in it that the confirmed facts do not carry is listed here, the piece waits for a person
-- (`review_status = 'pending_review'`, class `own_copy_unsupported`), and the review panel shows each one.
-- {version, origin: 'knowledge_idea', status: 'clean'|'flagged'|'unchecked', claims: string[]}.
--
-- Server-managed, like the other checks on this row: the client-write guard gains an own_copy_claims arm
-- so a publisher cannot clear the list. It refuses to run unless the live guard is the ENG-1256 one
-- (content_log present, 26 NEW. references — staging and production were checked on 21 Oct, same arms,
-- different comments) or already has this arm.

BEGIN;

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS own_copy_claims jsonb;

COMMENT ON COLUMN public.content_outputs.own_copy_claims IS
  'ENG-1528. For a piece written from a client idea (knowledge shelf): {version, origin, status, claims} — the figures nothing backs. Server-managed.';

DO $guard$
DECLARE
  live_src text;
BEGIN
  SELECT p.prosrc INTO live_src
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'content_outputs_block_sources_writes';
  IF live_src IS NULL THEN
    RAISE EXCEPTION 'ENG-1528: public.content_outputs_block_sources_writes() is missing';
  END IF;
  IF position('own_copy_claims' in live_src) > 0 THEN
    RETURN;
  END IF;
  IF position('content_log' in live_src) = 0
     OR (length(live_src) - length(replace(live_src, 'NEW.', ''))) / 4 <> 26 THEN
    RAISE EXCEPTION 'ENG-1528: public.content_outputs_block_sources_writes() is not the ENG-1256 body. Add the own_copy_claims arms to the live body by hand.';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.content_outputs_block_sources_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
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
         OR NEW.lesson_check IS NOT NULL
         OR NEW.content_log IS DISTINCT FROM '[]'::jsonb
         OR NEW.own_copy_claims IS NOT NULL THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/writing_rule_*/lesson_check/content_log/own_copy_claims are server-managed' USING ERRCODE = '42501';
      END IF;
      -- created_at is the grandfather boundary for BOTH the content_class gate and the §15 gate: a
      -- NULL verdict on a row created BEFORE the migration publishes under the legacy path. Force the
      -- trusted server clock on every non-service INSERT so the grandfather can never be forged.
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
         -- ENG-892: the lesson check holds the morning plan's unattended approval.
         OR NEW.lesson_check IS DISTINCT FROM OLD.lesson_check
         -- ENG-1256: the version log.
         OR NEW.content_log IS DISTINCT FROM OLD.content_log
         -- ENG-1528: the figures a client-idea piece could not back; the owner may not clear them.
         OR NEW.own_copy_claims IS DISTINCT FROM OLD.own_copy_claims
         -- ...and created_at may not be moved after the fact (re-grandfathering an existing row).
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/writing_rule_*/lesson_check/content_log/own_copy_claims/created_at are server-managed' USING ERRCODE = '42501';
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

REVOKE EXECUTE ON FUNCTION public.content_outputs_block_sources_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_outputs_block_sources_writes() TO service_role;

COMMIT;
