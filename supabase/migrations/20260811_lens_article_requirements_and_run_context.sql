BEGIN;

ALTER TABLE public.lens_versions
  ADD COLUMN IF NOT EXISTS writer_max_paragraph_words integer,
  ADD COLUMN IF NOT EXISTS writer_opening_summary_enabled boolean,
  ADD COLUMN IF NOT EXISTS writer_opening_summary_bullet_count integer,
  ADD COLUMN IF NOT EXISTS writer_opening_summary_max_words_per_bullet integer,
  ADD COLUMN IF NOT EXISTS writer_research_posture text;

CREATE OR REPLACE FUNCTION public.lens_versions_block_client_definitive_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.is_definitive IS TRUE THEN
        RAISE EXCEPTION 'lens_versions.is_definitive is server-managed; promote through promote_master_to_definitive()'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.client_confirmed_at IS NOT NULL
        OR NEW.client_confirmed_by_name IS NOT NULL
        OR NEW.client_confirmation_recorded_by IS NOT NULL
        OR NEW.client_confirmation_recorded_by_name IS NOT NULL
        OR NEW.client_confirmation_note IS NOT NULL
      THEN
        RAISE EXCEPTION 'lens_versions client-confirmation columns are server-managed; record through the confirmation route'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.writer_max_sentence_words IS NOT NULL
        OR NEW.writer_max_paragraph_sentences IS NOT NULL
        OR NEW.writer_max_paragraph_words IS NOT NULL
        OR NEW.writer_forbid_body_questions IS NOT NULL
        OR NEW.writer_forbid_body_exclamations IS NOT NULL
        OR NEW.writer_opening_summary_enabled IS NOT NULL
        OR NEW.writer_opening_summary_bullet_count IS NOT NULL
        OR NEW.writer_opening_summary_max_words_per_bullet IS NOT NULL
        OR NEW.writer_research_posture IS NOT NULL
        OR NEW.writer_constraints_confirmed_at IS NOT NULL
        OR NEW.writer_constraints_confirmed_by IS NOT NULL
        OR NEW.writer_constraints_confirmed_by_name IS NOT NULL
      THEN
        RAISE EXCEPTION 'lens_versions writer-constraint columns are server-managed; confirm through the writer-constraints route'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.is_definitive IS DISTINCT FROM OLD.is_definitive
        OR NEW.lens_type IS DISTINCT FROM OLD.lens_type
        OR NEW.lens_id IS DISTINCT FROM OLD.lens_id
      THEN
        RAISE EXCEPTION 'lens_versions.is_definitive / lens_type / lens_id are server-managed'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.client_confirmed_at IS DISTINCT FROM OLD.client_confirmed_at
        OR NEW.client_confirmed_by_name IS DISTINCT FROM OLD.client_confirmed_by_name
        OR NEW.client_confirmation_recorded_by IS DISTINCT FROM OLD.client_confirmation_recorded_by
        OR NEW.client_confirmation_recorded_by_name IS DISTINCT FROM OLD.client_confirmation_recorded_by_name
        OR NEW.client_confirmation_note IS DISTINCT FROM OLD.client_confirmation_note
      THEN
        RAISE EXCEPTION 'lens_versions client-confirmation columns are server-managed'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.writer_max_sentence_words IS DISTINCT FROM OLD.writer_max_sentence_words
        OR NEW.writer_max_paragraph_sentences IS DISTINCT FROM OLD.writer_max_paragraph_sentences
        OR NEW.writer_max_paragraph_words IS DISTINCT FROM OLD.writer_max_paragraph_words
        OR NEW.writer_forbid_body_questions IS DISTINCT FROM OLD.writer_forbid_body_questions
        OR NEW.writer_forbid_body_exclamations IS DISTINCT FROM OLD.writer_forbid_body_exclamations
        OR NEW.writer_opening_summary_enabled IS DISTINCT FROM OLD.writer_opening_summary_enabled
        OR NEW.writer_opening_summary_bullet_count IS DISTINCT FROM OLD.writer_opening_summary_bullet_count
        OR NEW.writer_opening_summary_max_words_per_bullet IS DISTINCT FROM OLD.writer_opening_summary_max_words_per_bullet
        OR NEW.writer_research_posture IS DISTINCT FROM OLD.writer_research_posture
        OR NEW.writer_constraints_confirmed_at IS DISTINCT FROM OLD.writer_constraints_confirmed_at
        OR NEW.writer_constraints_confirmed_by IS DISTINCT FROM OLD.writer_constraints_confirmed_by
        OR NEW.writer_constraints_confirmed_by_name IS DISTINCT FROM OLD.writer_constraints_confirmed_by_name
      THEN
        RAISE EXCEPTION 'lens_versions writer-constraint columns are server-managed'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.lens_versions_block_client_definitive_writes() IS
  'BEFORE INSERT OR UPDATE on lens_versions. Only service_role (or a claim-less ops session) may set is_definitive, move a version between lenses/types, write the R35 client-confirmation columns, or write the confirmed writer-constraint columns.';

DROP TRIGGER IF EXISTS lens_versions_block_client_definitive_writes_trg ON public.lens_versions;
CREATE TRIGGER lens_versions_block_client_definitive_writes_trg
  BEFORE INSERT OR UPDATE ON public.lens_versions
  FOR EACH ROW EXECUTE FUNCTION public.lens_versions_block_client_definitive_writes();

REVOKE ALL ON FUNCTION public.lens_versions_block_client_definitive_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lens_versions_block_client_definitive_writes() TO service_role;

COMMIT;
