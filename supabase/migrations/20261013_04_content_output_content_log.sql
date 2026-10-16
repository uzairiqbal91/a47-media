-- ENG-1256 — the version log on a piece.
--
-- APPLY BY HAND, STAGING ONLY. Do not apply this to production from this change.
--
-- One jsonb array on the current content_outputs row. Each entry is a version: when it was
-- generated, who made it (staff, the agent, or a person's name), the version number, the reject
-- (issue + the client's feedback) when that version was change-requested, and what the next
-- version changed. Selecting a new carousel render clears rejection_reason on the row; this
-- column is not in that update, so the earlier version's reject stays.
--
-- Idempotent. A database that does not have the column yet still opens the piece: the app reads
-- version_number and rejection_reason instead, and a log write that names the missing column is
-- a warning, not a failed reject or a failed generation.
--
-- The client-write guard gains a content_log arm so a publisher cannot forge the log. It refuses
-- to run unless the live function is still the ENG-892 body, or this arm is already there.

BEGIN;

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS content_log jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.content_outputs.content_log IS
  'ENG-1256. Append-only version log for this piece: [{version, generatedAt, createdBy, createdByKind, rejection, changed, key}]. Server-managed. Not cleared when a new render is selected.';

DO $guard$
DECLARE
  live_src text;
  live_digest text;
BEGIN
  SELECT p.prosrc, md5(p.prosrc) INTO live_src, live_digest
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'content_outputs_block_sources_writes';
  IF live_src IS NULL THEN
    RAISE EXCEPTION 'ENG-1256: public.content_outputs_block_sources_writes() is missing';
  END IF;
  IF position('content_log' in live_src) > 0 THEN
    RETURN;
  END IF;
  IF live_digest IS DISTINCT FROM '9cd451581af37b26bfae87e13e4953f8' THEN
    RAISE EXCEPTION 'ENG-1256: public.content_outputs_block_sources_writes() is not the ENG-892 body (md5 %). Add the content_log arms to the live body by hand.', live_digest;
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
         OR NEW.content_log IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/writing_rule_*/lesson_check/content_log are server-managed' USING ERRCODE = '42501';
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
         -- ENG-1256: the version log is the record of who made each version and why it was rejected.
         OR NEW.content_log IS DISTINCT FROM OLD.content_log
         -- ...and created_at may not be moved after the fact (re-grandfathering an existing row).
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'sources/research_derived/content_class/guideline_*/article_requirements_*/writing_rule_*/lesson_check/content_log/created_at are server-managed' USING ERRCODE = '42501';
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
