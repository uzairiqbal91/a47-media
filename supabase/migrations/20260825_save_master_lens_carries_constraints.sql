-- ENG-404 U13 / KD19 — a master-lens EDIT must not revoke what the client agreed to.
--
-- APPLIED TO PROD 2026-08-25. Verified before applying that the deployed body still hashed to
-- ENG-388's recorded md5 024ef7579c24352432ebc83b03832a89, so the repo's history matched what was
-- actually running. The body below is now deployed and hashes to md5 cfa9963129057f404585e4460a04e702;
-- grants re-verified authenticated=f, anon=f, service_role=t. Do not reformat inside $function$
-- without re-checking that hash.
--
-- ─── This is a live bug, found while building U13, not a change U13 needs ───
--
-- `save_master_lens_version` (ENG-388) carries exactly ONE writer column onto the new version:
-- `writer_target_article_words`. Every other constraint column is left NULL — including the
-- confirmed article word band, the four voice rules, and the three attestation columns naming who
-- agreed and when.
--
-- `resolveWriterConstraints` reads a NULL attestation as "this client has confirmed nothing" and
-- falls back to `HOUSE_DEFAULT_CONSTRAINTS`, where both `forbid*` are FALSE. So every ordinary edit
-- of a master lens silently reverts that client to house defaults, and nothing anywhere says so.
--
-- It has already happened once. On 2026-08-24 09:15 an operator edited **Daman Markets (prod)**.
-- Lens 699ab82d… v2 carried a 600–800 word band, a 20-word sentence cap and both `forbid*` rules
-- TRUE, confirmed 2026-08-17 by a named person. v3 — current AND definitive, so it is what the
-- writer reads — carried none of them:
--
--     v | is_current | is_definitive | min_w | max_w | max_sent | no_q | no_excl | target | by
--     1 | f          | f             |       |       |          |      |         |        |
--     2 | f          | f             |   600 |   800 |       20 | t    | t       |    700 | pengu
--     3 | t          | t             |       |       |          |      |         |    700 |
--
-- ─── How bad it actually was, measured rather than assumed ───
--
-- Not as bad as it first reads, and the difference matters for anyone judging this later. That
-- workspace was ARCHIVED at 12:03 the same day — under three hours after the edit — and generated
-- zero pieces in between. So no content was ever produced under the wrong rules, and no ACTIVE
-- client had lost an agreement when this was written: a census of all seven active workspaces
-- holding a current master lens found `earlier_agreement_existed = false` for every one.
--
-- What was true is the exposure. SIX of those seven hold a confirmed agreement on their current
-- version, and every one of them was a single ordinary lens edit away from silently losing it. That
-- is what this file closes.
--
-- ─── Why the fix belongs HERE and not in U13's apply path ───
--
-- KD19 requires the review's apply path to carry the attestation forward. Implementing that in the
-- apply path alone would fix the rare path and leave the common one broken — an operator editing the
-- lens by hand is how the client above lost their rules. One function performs all master-lens
-- saves; carrying the columns here fixes every caller at once, U13 included.
--
-- ─── Why carry-forward rather than re-confirmation ───
--
-- The confirmation is a person vouching for rules that rewrite a client's prose. Editing the lens
-- text does not withdraw that: the operator changed wording, they did not un-agree to a word band.
-- Requiring re-confirmation after every edit would make the safe act (fix a typo) also the act that
-- disarms enforcement, which is the failure mode this is fixing, wearing a different hat.
--
-- Two columns deliberately NOT carried, and there are none: all fifteen move together. Carrying the
-- band without the attestation would leave a band nothing enforces (the resolver keys on the
-- attestation); carrying the attestation without the band would claim someone agreed to nothing.
--
-- ─── The prosrc discipline this function carries ───
--
-- ENG-388 reconciled the deployed body against `pg_proc.prosrc` so a replay reproduces production
-- (md5 024ef7579c24352432ebc83b03832a89). That hash is superseded BY THIS FILE: the body below is
-- the previous one plus the carried columns. Re-hash after applying and record the new value in the
-- graduated migration's header.

BEGIN;

CREATE OR REPLACE FUNCTION public.save_master_lens_version(
  p_lens_id uuid,
  p_expected_version integer,
  p_json_payload jsonb,
  p_changed_by uuid,
  p_carried_target integer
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

  -- Table-qualified deliberately: `is_definitive` is also a RETURNS TABLE output name, which
  -- PL/pgSQL treats as a variable in scope. Unqualified it raises 42702 at RUNTIME, not at CREATE
  -- time — it would deploy clean and fail on the first real save of a Definitive lens.
  IF v_current.is_definitive THEN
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
    p_lens_id, v_next, p_json_payload, true, v_current.is_definitive,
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

  RETURN QUERY SELECT 'ok'::text, v_new_id, v_next, v_current.is_definitive, v_next;
END;
$function$;

-- Grants are re-asserted because CREATE OR REPLACE keeps the existing ACL, and re-stating them
-- costs nothing while a silent drift here is an audit-forgery vector (`p_changed_by` is caller-
-- supplied). Revoking from PUBLIC alone is NOT sufficient on Supabase, where `authenticated` holds
-- its own default EXECUTE grant.
REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer) FROM authenticated;
REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer) TO service_role;

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. The grants survived the replace:
--      SELECT has_function_privilege('authenticated',
--        'public.save_master_lens_version(uuid,integer,jsonb,uuid,integer)', 'EXECUTE') AS authenticated,
--             has_function_privilege('service_role',
--        'public.save_master_lens_version(uuid,integer,jsonb,uuid,integer)', 'EXECUTE') AS service_role;
--      -> authenticated = f, service_role = t
--
-- 2. Record the new body hash for the graduated migration's header:
--      SELECT md5(prosrc) FROM pg_proc WHERE proname = 'save_master_lens_version';
--
-- 3. A save carries the attestation forward (ALWAYS-ROLLED-BACK):
--      BEGIN;
--      SELECT * FROM save_master_lens_version(
--        '<lens with a confirmed current version>',
--        <its current version_number>,
--        '{}'::jsonb, '<staff uuid>', 700);
--      SELECT version_number, writer_article_min_words, writer_forbid_body_questions,
--             writer_constraints_confirmed_by_name
--        FROM lens_versions WHERE lens_id = '<lens>' ORDER BY version_number DESC LIMIT 2;
--      -- the new row must match the replaced one on all fourteen carried columns
--      ROLLBACK;
