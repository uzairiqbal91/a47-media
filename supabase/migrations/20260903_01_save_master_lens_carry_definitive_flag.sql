-- ENG-481 round 2 — a voice edit on a LIVE workspace is a held draft until the lens review is done.
--
-- APPLIED TO STAGING AND PROD 2026-09-03 (hand-run by Andre, verified after each): one pg_proc
-- row, six-argument signature, grants authenticated=f, anon=f, service_role=t, body md5
-- 0e9a32e9c2d778b42a3227b6dd7f2548 on both. A rolled-back probe on each confirmed: carry=false
-- leaves the previous definitive row in force and inserts the new row current-but-not-definitive
-- with the attestation carried; the five-argument call still carries definitive as before. The
-- body below is the 2026-08-25 body (md5 cfa9963129057f404585e4460a04e702) plus one flag; do not
-- reformat inside $function$ without re-hashing.
--
-- ─── Why the function, and not the workflow ───
--
-- Until now a save on a live workspace went live the instant this function returned: it demoted
-- the old definitive row and inserted the new one with `is_definitive = v_current.is_definitive`
-- (i.e. true). The guideline-regen workflow's promotion step was a second promoter, not the first.
-- Removing the workflow step alone changes nothing — the RPC had already done it.
--
-- Andre, 2026-09-03, after editing a live client's voice and watching the rules change before he
-- had run the review: "if I have not done the Lens review, then nothing should change". So on a
-- live workspace the save now inserts the new version as CURRENT (the editor shows it) but NOT
-- definitive (the writer keeps the previous version), and leaves the previous definitive row
-- exactly as it was. Promotion happens when the review is applied or cleared, or when a staffer
-- explicitly applies without one. Onboarding workspaces keep carrying `is_definitive` as before.
--
-- ─── Why DROP + CREATE, and a defaulted argument ───
--
-- `CREATE OR REPLACE` with a new parameter list creates a SECOND function; the five-argument one
-- survives with its grants, PostgREST sees two candidates for a named-argument call and refuses
-- with "could not choose the best candidate". So the old signature is dropped in the same
-- transaction. The new argument DEFAULTS to true (today's behaviour) so that code deployed
-- before this file is applied — or rolled back after it — keeps working: a five-key call still
-- resolves. Rolling this migration back while the new code is deployed is the dangerous
-- direction (every save would fail); revert code first, and leave the six-argument body in place.
--
-- The 15-column writer-constraint carry (ENG-404 / KD19) is untouched: a draft inherits the
-- confirmed limits and attestation from the row it replaces, exactly as before.

BEGIN;

DROP FUNCTION IF EXISTS public.save_master_lens_version(uuid, integer, jsonb, uuid, integer);

CREATE FUNCTION public.save_master_lens_version(
  p_lens_id uuid,
  p_expected_version integer,
  p_json_payload jsonb,
  p_changed_by uuid,
  p_carried_target integer,
  p_carry_definitive boolean DEFAULT true
)
RETURNS TABLE(
  status text,
  version_id uuid,
  version_number integer,
  is_definitive boolean,
  current_version integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_current lens_versions%ROWTYPE;
  v_new_id uuid;
  v_next integer;
  v_new_definitive boolean;
BEGIN
  -- Serialise every saver for this lens on a row whose identity does not move. Locking the
  -- current-version row instead would make a losing racer's predicate stop matching under
  -- READ COMMITTED, turning today's `stale` (409, reload) into a `not_found` (404).
  PERFORM 1 FROM lenses WHERE id = p_lens_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::integer, NULL::boolean, NULL::integer;
    RETURN;
  END IF;

  SELECT * INTO v_current
    FROM lens_versions
   WHERE lens_versions.lens_id = p_lens_id
     AND lens_versions.is_current = true;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::integer, NULL::boolean, NULL::integer;
    RETURN;
  END IF;

  IF v_current.lens_type IS DISTINCT FROM 'master' THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::integer, NULL::boolean, NULL::integer;
    RETURN;
  END IF;

  IF v_current.version_number IS DISTINCT FROM p_expected_version THEN
    RETURN QUERY SELECT 'stale'::text, NULL::uuid, NULL::integer, NULL::boolean, v_current.version_number;
    RETURN;
  END IF;

  UPDATE lens_versions SET is_current = false WHERE lens_versions.id = v_current.id;

  -- ENG-481: the new row is definitive only when the replaced row was AND the caller carries it.
  -- A live-workspace save passes false: the previous definitive row keeps its flag, the writer
  -- keeps reading it, and the new row waits as a draft.
  v_new_definitive := v_current.is_definitive AND p_carry_definitive;

  -- Table-qualified deliberately: `is_definitive` is also a RETURNS TABLE output name, which
  -- PL/pgSQL treats as a variable in scope. Unqualified it raises 42702 at RUNTIME, not at CREATE
  -- time — it would deploy clean and fail on the first real save of a Definitive lens.
  IF v_new_definitive THEN
    UPDATE lens_versions
       SET is_definitive = false
     WHERE lens_versions.lens_id = p_lens_id
       AND lens_versions.is_definitive = true;
  END IF;

  v_next := v_current.version_number + 1;

  -- ENG-404 / KD19 — every writer-constraint column rides across from the replaced version.
  --
  -- `writer_target_article_words` keeps taking its value from the caller: `targetToCarryForward`
  -- resolves it in TypeScript, through `resolveApprovedLensVersion`, and falls back to the approved
  -- version when the replaced row carries none. That fallback has no SQL equivalent here, and when
  -- the replaced row does carry a target the two agree.
  --
  -- The other fourteen are carried straight from `v_current`. There is no fallback to invent for
  -- them: a client either confirmed constraints against some version of this lens or did not, and
  -- reaching past the replaced row to find an older confirmation would resurrect rules the operator
  -- may have deliberately edited away.
  INSERT INTO lens_versions (
    lens_id, version_number, json_payload, is_current, is_definitive,
    created_by, lens_type,
    writer_target_article_words,
    writer_article_min_words,
    writer_article_max_words,
    writer_max_sentence_words,
    writer_max_paragraph_sentences,
    writer_max_paragraph_words,
    writer_forbid_body_questions,
    writer_forbid_body_exclamations,
    writer_opening_summary_enabled,
    writer_opening_summary_bullet_count,
    writer_opening_summary_max_words_per_bullet,
    writer_research_posture,
    writer_constraints_confirmed_at,
    writer_constraints_confirmed_by,
    writer_constraints_confirmed_by_name
  ) VALUES (
    p_lens_id, v_next, p_json_payload, true, v_new_definitive,
    p_changed_by, 'master',
    p_carried_target,
    v_current.writer_article_min_words,
    v_current.writer_article_max_words,
    v_current.writer_max_sentence_words,
    v_current.writer_max_paragraph_sentences,
    v_current.writer_max_paragraph_words,
    v_current.writer_forbid_body_questions,
    v_current.writer_forbid_body_exclamations,
    v_current.writer_opening_summary_enabled,
    v_current.writer_opening_summary_bullet_count,
    v_current.writer_opening_summary_max_words_per_bullet,
    v_current.writer_research_posture,
    v_current.writer_constraints_confirmed_at,
    v_current.writer_constraints_confirmed_by,
    v_current.writer_constraints_confirmed_by_name
  )
  RETURNING lens_versions.id INTO v_new_id;

  RETURN QUERY SELECT 'ok'::text, v_new_id, v_next, v_new_definitive, v_next;
END;
$function$;

-- Grants are stated against the NEW signature: DROP + CREATE attaches the default EXECUTE grant
-- (PUBLIC, and on Supabase `authenticated` holds its own), and `p_changed_by` is caller-supplied,
-- so leaving that default in place would be an audit-forgery vector.
REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer, boolean) FROM authenticated;
REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer, boolean) TO service_role;

COMMIT;

-- ─── Verify (staging, then prod, after hand-apply) ───
-- 1. Exactly one function of this name survives, and the grants hold:
--      SELECT count(*) FROM pg_proc WHERE proname = 'save_master_lens_version';           -- 1
--      SELECT has_function_privilege('authenticated',
--        'public.save_master_lens_version(uuid,integer,jsonb,uuid,integer,boolean)', 'EXECUTE') AS authenticated,
--             has_function_privilege('service_role',
--        'public.save_master_lens_version(uuid,integer,jsonb,uuid,integer,boolean)', 'EXECUTE') AS service_role;
--      -> authenticated = f, service_role = t
--
-- 2. Record the new body hash in this header:
--      SELECT md5(prosrc) FROM pg_proc WHERE proname = 'save_master_lens_version';
--
-- 3. A held draft leaves the definitive row alone (ALWAYS-ROLLED-BACK):
--      BEGIN;
--      SELECT * FROM save_master_lens_version(
--        '<lens whose current version is definitive>', <its version_number>,
--        '{}'::jsonb, '<staff uuid>', 700, false);
--      SELECT version_number, is_current, is_definitive, writer_constraints_confirmed_by_name
--        FROM lens_versions WHERE lens_id = '<lens>' ORDER BY version_number DESC LIMIT 2;
--      -- new row: is_current = t, is_definitive = f, attestation carried
--      -- old row: is_current = f, is_definitive = t (unchanged)
--      ROLLBACK;
