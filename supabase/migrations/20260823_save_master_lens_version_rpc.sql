-- ENG-388 — one transaction for the three writes a master-lens save performs.
--
-- `saveMasterLens` (src/lib/clients/master-lens-saver.ts) issued three separate PostgREST calls
-- with no transaction between them:
--
--   1. clear `is_current` on the prior version   (CAS on version_number)
--   2. demote the prior `is_definitive` version
--   3. insert the new version, inheriting `is_definitive`
--
-- Step 2 COMMITS before step 3 runs. Between them the lens holds no Definitive version, so
-- `resolveApprovedLensVersion` falls to `awaiting_promotion` and `prepareRun` REFUSES to generate
-- for that workspace — the client's approved voice has silently stopped existing. A compensating
-- restore on the insert-error path narrowed that window but could not remove it: a process death
-- between the demote and the restore still strands the lens, and step 1 has the same shape.
--
-- ENG-366 made lens edits a routine response to an operator request rather than a rare
-- onboarding-time event, which raised the exposure enough to be worth closing properly. Modelled on
-- `promote_master_to_definitive`, which has always held its writes in one function body.
--
-- ─── Why the lock is taken on `lenses`, not on the current version row ───
--
-- The obvious `SELECT … WHERE is_current = true FOR UPDATE` is wrong here. Two concurrent savers
-- would both queue on that row; the winner sets `is_current = false` on it, and when the loser's
-- lock is granted PostgreSQL re-evaluates the predicate under READ COMMITTED (EvalPlanQual), the
-- row no longer matches, and the loser gets NOT FOUND. That would turn today's `stale` answer —
-- which the route renders as a 409 conflict envelope telling the operator to reload — into a 404.
-- Locking the parent `lenses` row instead serialises savers on a row whose identity never moves, so
-- the loser reads the winner's new version and correctly reports `stale` with its number.
--
-- ─── Grants ───
--
-- SECURITY DEFINER + a caller-supplied `p_changed_by` is an audit-forgery vector if any client role
-- can reach it. Per the repo rule for this class of RPC: REVOKE from PUBLIC and authenticated,
-- GRANT to service_role only. Revoking from PUBLIC alone is NOT sufficient on Supabase, where
-- `authenticated` carries its own default EXECUTE grant.
--
-- The `lens_versions_block_client_definitive_writes` trigger is unaffected: it branches on
-- `auth.role()`, which reads the request's JWT claim and is unchanged by SECURITY DEFINER. The only
-- caller is the staff service client, for which `auth.role()` is 'service_role' and the trigger
-- short-circuits — exactly as it did for the three direct writes this replaces.
--
-- ─── This body is byte-identical to what is deployed ───
--
-- Applied to production 2026-08-23 ahead of the code that calls it (additive; nothing reached it
-- until then). The body below was then reconciled against `pg_proc.prosrc` so a fresh replay
-- reproduces production exactly — md5(prosrc) = 024ef7579c24352432ebc83b03832a89. Do not reformat
-- inside the $function$ block without re-checking that hash; a migration history that produces a
-- different function body than production is a divergence nobody notices until it matters.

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

  INSERT INTO lens_versions (
    lens_id, version_number, json_payload, is_current, is_definitive,
    created_by, lens_type, writer_target_article_words
  ) VALUES (
    p_lens_id, v_next, p_json_payload, true, v_current.is_definitive,
    p_changed_by, 'master', p_carried_target
  )
  RETURNING lens_versions.id INTO v_new_id;

  RETURN QUERY SELECT 'ok'::text, v_new_id, v_next, v_current.is_definitive, v_next;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer) FROM authenticated;
REVOKE ALL ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.save_master_lens_version(uuid, integer, jsonb, uuid, integer) TO service_role;
