--
-- PostgreSQL database dump
--

\restrict D2MH53rSub3SNzgfVrxW7C6DMosFJ2nCV4iJQbc0G2cL6LaRQr3o3T5lEDmzEFm

-- Dumped from database version 17.6
-- Dumped by pg_dump version 18.4

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: add_credits(uuid, integer, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.add_credits(p_publisher_id uuid, p_amount integer, p_description text, p_stripe_payment_id text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_new_balance INTEGER;
  v_existing_id UUID;
BEGIN
  -- Guard: prevent zero or negative amounts
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Fast-path idempotency check: return -1 if already processed
  SELECT id INTO v_existing_id
    FROM credit_transactions
    WHERE stripe_payment_id = p_stripe_payment_id;
  IF FOUND THEN
    RETURN -1;
  END IF;

  -- Update balance (ceiling constraint CHECK (balance <= 100000) on table)
  UPDATE credits
    SET balance = balance + p_amount,
        updated_at = now()
    WHERE publisher_id = p_publisher_id
    RETURNING balance INTO v_new_balance;

  -- Handle missing credits row (upsert for edge case)
  IF NOT FOUND THEN
    INSERT INTO credits (publisher_id, balance)
      VALUES (p_publisher_id, p_amount)
      RETURNING balance INTO v_new_balance;
  END IF;

  -- Log transaction (unique index is safety net for concurrent webhooks)
  BEGIN
    INSERT INTO credit_transactions (
      publisher_id, type, amount, description,
      stripe_payment_id, balance_after
    ) VALUES (
      p_publisher_id, 'purchase', p_amount, p_description,
      p_stripe_payment_id, v_new_balance
    );
  EXCEPTION WHEN unique_violation THEN
    -- Concurrent webhook beat us — the whole transaction rolls back
    RETURN -1;
  END;

  RETURN v_new_balance;
END;
$$;


--
-- Name: append_compliance_audit_and_transition(uuid, uuid, integer, text, text, text, uuid, uuid, text, jsonb, text, text, integer, integer, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.append_compliance_audit_and_transition(p_client_workspace_id uuid, p_compliance_piece_id uuid, p_expected_version integer, p_new_status text, p_action text, p_decision text, p_actor_id uuid, p_ruleset_snapshot_id uuid, p_rendered_output_hash text, p_content jsonb, p_content_canonical text, p_payload_hmac text, p_hmac_key_version integer, p_hmac_schema_version integer, p_genesis_prev_hash text, p_approval jsonb DEFAULT NULL::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_piece        compliance_pieces;
  v_existing     compliance_approvals;
  v_head         compliance_audit_chain_head;
  v_prev         text;
  v_seq          bigint;
  v_entry_hash   text;
  v_approval_id  uuid;
  v_new_version  integer;
BEGIN
  -- Lock the piece first (consistent lock order: piece -> chain head), if any.
  IF p_compliance_piece_id IS NOT NULL THEN
    SELECT * INTO v_piece FROM compliance_pieces WHERE id = p_compliance_piece_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'compliance piece % not found', p_compliance_piece_id;
    END IF;
    IF v_piece.client_workspace_id <> p_client_workspace_id THEN
      RAISE EXCEPTION 'piece % is not bound to workspace %', p_compliance_piece_id, p_client_workspace_id;
    END IF;

    -- Idempotent approve: same approver + same approved artifact already live => no-op. Gated on the
    -- version NOT having drifted (CAS) so a stale-version re-approve during a concurrent edit falls
    -- through to the explicit CAS check below instead of short-circuiting to a (now-stale) success.
    IF p_action = 'approve' AND v_piece.status = 'approved' AND v_piece.current_approval_id IS NOT NULL THEN
      SELECT * INTO v_existing FROM compliance_approvals WHERE id = v_piece.current_approval_id;
      IF FOUND
         AND v_existing.approver_id = p_actor_id
         AND v_existing.approved_artifact_hash = (p_approval->>'approved_artifact_hash')
         AND (p_expected_version IS NULL OR v_piece.version = p_expected_version) THEN
        RETURN jsonb_build_object(
          'already_approved', true, 'approval_id', v_existing.id,
          'piece_version', v_piece.version, 'seq', NULL
        );
      END IF;
    END IF;

    IF p_expected_version IS NOT NULL AND v_piece.version <> p_expected_version THEN
      RAISE EXCEPTION 'stale compliance piece (expected version %, got %)',
        p_expected_version, v_piece.version USING ERRCODE = '40001';
    END IF;

    -- Validate approve authority UP FRONT (fail fast, before touching the chain). Atomic
    -- rollback would undo a post-append failure too, but validating here keeps the chain clean.
    IF p_new_status IS NOT NULL AND p_action = 'approve' THEN
      IF p_actor_id IS NULL THEN
        RAISE EXCEPTION 'approve requires a server-resolved actor_id';
      END IF;
      -- Separation of duties: approver must differ from creator AND last editor (R4, AE11).
      IF p_actor_id = v_piece.created_by OR p_actor_id = v_piece.last_editor_id THEN
        RAISE EXCEPTION 'separation of duties: approver % may not be the creator or last editor', p_actor_id;
      END IF;
      -- DB-enforced approver authority; is_staff is never sufficient (R4, AE8).
      IF NOT is_workspace_approver(p_actor_id, p_client_workspace_id) THEN
        RAISE EXCEPTION 'actor % is not a configured approver for workspace %', p_actor_id, p_client_workspace_id;
      END IF;
      IF p_ruleset_snapshot_id IS NULL
         OR (p_approval->>'approved_artifact_hash') IS NULL
         OR COALESCE(p_approval->>'approver_name', '') = '' THEN
        RAISE EXCEPTION 'approve requires ruleset_snapshot_id, approved_artifact_hash, and a resolved approver_name (never Unknown)';
      END IF;
    END IF;
  END IF;

  -- Lock + advance the chain head, derive seq + prev, append the audit row.
  SELECT * INTO v_head FROM compliance_audit_chain_head
    WHERE client_workspace_id = p_client_workspace_id FOR UPDATE;
  IF NOT FOUND THEN
    IF p_genesis_prev_hash IS NULL THEN
      RAISE EXCEPTION 'first append for workspace % requires a genesis prev_hash', p_client_workspace_id;
    END IF;
    v_prev := p_genesis_prev_hash;
    v_seq  := 1;
    INSERT INTO compliance_audit_chain_head (client_workspace_id, last_seq, last_entry_hash)
      VALUES (p_client_workspace_id, 0, p_genesis_prev_hash);
  ELSE
    v_prev := v_head.last_entry_hash;
    v_seq  := v_head.last_seq + 1;
  END IF;
  IF v_prev IS NULL THEN
    RAISE EXCEPTION 'chain head for workspace % has a NULL prev_hash', p_client_workspace_id;
  END IF;

  -- MUST byte-match audit-chain.ts computeEntryHash: sha256(prev || seq || payload_hmac).
  v_entry_hash := encode(sha256(convert_to(v_prev || v_seq::text || p_payload_hmac, 'UTF8')), 'hex');

  INSERT INTO compliance_audit_log (
    client_workspace_id, seq, prev_hash, entry_hash, payload_hmac, hmac_key_version,
    hmac_schema_version, compliance_piece_id, action, decision, actor_id,
    ruleset_snapshot_id, rendered_output_hash, content, content_canonical
  ) VALUES (
    p_client_workspace_id, v_seq, v_prev, v_entry_hash, p_payload_hmac, p_hmac_key_version,
    p_hmac_schema_version, p_compliance_piece_id, p_action, p_decision, p_actor_id,
    p_ruleset_snapshot_id, p_rendered_output_hash, p_content, p_content_canonical
  );

  UPDATE compliance_audit_chain_head
     SET last_seq = v_seq, last_entry_hash = v_entry_hash, updated_at = now()
   WHERE client_workspace_id = p_client_workspace_id;

  -- Apply the gate transition atomically with the append.
  IF p_compliance_piece_id IS NOT NULL AND p_new_status IS NOT NULL THEN
    IF p_action = 'approve' THEN
      -- Authority + separation of duties + required fields are validated above (R4, AE8, AE11).
      INSERT INTO compliance_approvals (
        compliance_piece_id, client_workspace_id, approver_id, approver_name,
        ruleset_snapshot_id, approved_artifact_hash
      ) VALUES (
        p_compliance_piece_id, p_client_workspace_id, p_actor_id, p_approval->>'approver_name',
        p_ruleset_snapshot_id, p_approval->>'approved_artifact_hash'
      ) RETURNING id INTO v_approval_id;

      UPDATE compliance_pieces
         SET status = 'approved', current_approval_id = v_approval_id,
             ruleset_snapshot_id = p_ruleset_snapshot_id,
             approved_artifact_hash = p_approval->>'approved_artifact_hash',
             version = version + 1, updated_at = now()
       WHERE id = p_compliance_piece_id;

    ELSIF p_action = 'edit_void' THEN
      -- Any edit voids the live approval and returns to draft (R5).
      UPDATE compliance_approvals
         SET superseded_at = now(), superseded_reason = COALESCE(p_decision, 'edit')
       WHERE compliance_piece_id = p_compliance_piece_id AND superseded_at IS NULL;
      UPDATE compliance_pieces
         SET status = p_new_status, current_approval_id = NULL, approved_artifact_hash = NULL,
             last_editor_id = COALESCE(p_actor_id, last_editor_id),
             version = version + 1, updated_at = now()
       WHERE id = p_compliance_piece_id;

    ELSE
      -- Non-edit transitions (submit / reject / publish_start / publish_rollup /
      -- requeue_stale_ruleset / retract) MUST NOT touch last_editor_id. That prong of
      -- separation-of-duties is maintained ONLY by genuine content edits (onContentEdited
      -- draft-tracking + the edit_void branch above). Overwriting it here -- e.g. the creator
      -- submitting a draft that a DIFFERENT user last edited -- would erase the real last-editor
      -- and let that editor later approve content they edited (defeats R4/KTD5 last-editor prong).
      UPDATE compliance_pieces
         SET status = p_new_status,
             version = version + 1, updated_at = now()
       WHERE id = p_compliance_piece_id;
    END IF;

    SELECT version INTO v_new_version FROM compliance_pieces WHERE id = p_compliance_piece_id;
  END IF;

  RETURN jsonb_build_object(
    'seq', v_seq, 'entry_hash', v_entry_hash,
    'approval_id', v_approval_id, 'piece_version', v_new_version
  );
END;
$$;


--
-- Name: FUNCTION append_compliance_audit_and_transition(p_client_workspace_id uuid, p_compliance_piece_id uuid, p_expected_version integer, p_new_status text, p_action text, p_decision text, p_actor_id uuid, p_ruleset_snapshot_id uuid, p_rendered_output_hash text, p_content jsonb, p_content_canonical text, p_payload_hmac text, p_hmac_key_version integer, p_hmac_schema_version integer, p_genesis_prev_hash text, p_approval jsonb); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.append_compliance_audit_and_transition(p_client_workspace_id uuid, p_compliance_piece_id uuid, p_expected_version integer, p_new_status text, p_action text, p_decision text, p_actor_id uuid, p_ruleset_snapshot_id uuid, p_rendered_output_hash text, p_content jsonb, p_content_canonical text, p_payload_hmac text, p_hmac_key_version integer, p_hmac_schema_version integer, p_genesis_prev_hash text, p_approval jsonb) IS 'Atomic gate transition + hash-chain audit append (KTD1/KTD6). service_role only.';


--
-- Name: block_compliance_audit_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.block_compliance_audit_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  RAISE EXCEPTION 'compliance_audit_log is append-only (% denied)', TG_OP;
END;
$$;


--
-- Name: broadcast_agent_message(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.broadcast_agent_message() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  BEGIN
    PERFORM pg_notify(
      'agent_message',
      json_build_object(
        'workspace_id', NEW.workspace_id,
        'conversation_id', NEW.conversation_id,
        'message_id', NEW.id,
        'role', NEW.role,
        'message_type', NEW.message_type
      )::text
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Agent message broadcast failed for message %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$$;


--
-- Name: deduct_credit(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.deduct_credit(p_publisher_id uuid, p_run_id uuid DEFAULT NULL::uuid, p_description text DEFAULT 'Content generation'::text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  -- Atomic: check + deduct in one statement, row-level lock prevents races
  UPDATE credits
  SET balance = balance - 1, updated_at = now()
  WHERE publisher_id = p_publisher_id AND balance > 0
  RETURNING balance INTO v_new_balance;

  -- If no row updated, balance was 0
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient credits' USING ERRCODE = 'P0001';
  END IF;

  -- Record the transaction
  INSERT INTO credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -1, p_description, p_run_id, v_new_balance);

  RETURN v_new_balance;
END;
$$;


--
-- Name: deduct_credits(uuid, integer, text, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.deduct_credits(p_publisher_id uuid, p_amount integer, p_description text DEFAULT 'AI Video generation'::text, p_related_id uuid DEFAULT NULL::uuid, p_dedupe_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Idempotency on the dedicated column (NOT related_run_id, which is FK'd to runs)
  IF p_dedupe_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.credit_transactions
    WHERE dedupe_id = p_dedupe_id AND type = 'deduction'
  ) THEN
    RETURN -1;
  END IF;

  UPDATE public.credits
  SET balance = balance - p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id AND balance >= p_amount
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient credits';
  END IF;

  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -p_amount, p_description, p_related_id, p_dedupe_id, v_new_balance);

  RETURN v_new_balance;
END;
$$;


--
-- Name: enforce_jurisdiction_set_no_exempt_pieces(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_jurisdiction_set_no_exempt_pieces() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.jurisdiction IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.jurisdiction IS DISTINCT FROM OLD.jurisdiction) THEN
    IF EXISTS (
      SELECT 1 FROM compliance_pieces
      WHERE client_workspace_id = NEW.client_workspace_id
        AND status IN ('not_regulated','legacy_exempt')
    ) THEN
      RAISE EXCEPTION
        'Cannot configure jurisdiction for workspace % while not_regulated/legacy_exempt pieces exist (resolve them first)',
        NEW.client_workspace_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_regulated_piece_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_regulated_piece_status() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_jurisdiction text;
BEGIN
  IF NEW.status IN ('not_regulated','legacy_exempt') THEN
    SELECT jurisdiction INTO v_jurisdiction
      FROM compliance_workspace_config
      WHERE client_workspace_id = NEW.client_workspace_id;
    IF v_jurisdiction IS NOT NULL THEN
      RAISE EXCEPTION
        'Cannot mark piece in jurisdiction-configured workspace % as % (laundering guard)',
        NEW.client_workspace_id, NEW.status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: feed_nearest_centroid(public.vector, text, double precision, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.feed_nearest_centroid(query_embedding public.vector, p_jurisdiction text, match_threshold double precision, p_window_start timestamp with time zone) RETURNS TABLE(centroid_id uuid, similarity double precision)
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
BEGIN
  RETURN QUERY
  SELECT fc.id AS centroid_id, 1 - (fc.centroid <=> query_embedding) AS similarity
  FROM feed_cluster_centroids fc
  WHERE fc.jurisdiction IS NOT DISTINCT FROM p_jurisdiction
    AND fc.window_start >= p_window_start
    AND fc.centroid IS NOT NULL
    AND 1 - (fc.centroid <=> query_embedding) > match_threshold
  ORDER BY fc.centroid <=> query_embedding
  LIMIT 1;
END;
$$;


--
-- Name: FUNCTION feed_nearest_centroid(query_embedding public.vector, p_jurisdiction text, match_threshold double precision, p_window_start timestamp with time zone); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.feed_nearest_centroid(query_embedding public.vector, p_jurisdiction text, match_threshold double precision, p_window_start timestamp with time zone) IS 'Read-only nearest-centroid for the feed-cluster cron (KTD10). Mirrors search_brand_knowledge. service_role only.';


--
-- Name: handle_graphic_image_upload(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_graphic_image_upload() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  extracted_run_id text;
  image_urls jsonb;
BEGIN
  -- Only process Graphic/ files in A47 bucket
  IF NEW.bucket_id != 'A47' OR NEW.name NOT LIKE 'Graphic/%'
     OR NEW.name = 'Graphic/.emptyFolderPlaceholder' THEN
    RETURN NEW;
  END IF;

  -- Extract run_id UUID from filename
  extracted_run_id := (regexp_match(
    NEW.name,
    'Graphic/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'
  ))[1];

  IF extracted_run_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Aggregate all image URLs for this run, ordered by upload time
  SELECT jsonb_agg(
    'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/A47/' || name
    ORDER BY created_at ASC
  )
  INTO image_urls
  FROM storage.objects
  WHERE bucket_id = 'A47'
    AND name LIKE 'Graphic/' || extracted_run_id || '%'
    AND name != 'Graphic/.emptyFolderPlaceholder';

  -- Update content_outputs for the matching run
  UPDATE public.content_outputs
  SET generated_image_urls = image_urls
  WHERE run_id = extracted_run_id::uuid
    AND is_current = true;

  RETURN NEW;
END;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  INSERT INTO public.publishers (id, display_name)
  VALUES (
    NEW.id,
    COALESCE(
      NEW.raw_user_meta_data ->> 'display_name',
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.email
    )
  );
  RETURN NEW;
END;
$$;


--
-- Name: immutable_array_to_text(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.immutable_array_to_text(arr text[]) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT coalesce(array_to_string(arr, ' '), '');
$$;


--
-- Name: increment_client_workspace_version(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.increment_client_workspace_version() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.sample_inputs IS DISTINCT FROM OLD.sample_inputs
     AND NEW.name = OLD.name
     AND NEW.slug = OLD.slug
     AND NEW.lens_id IS NOT DISTINCT FROM OLD.lens_id
     AND NEW.brand_kit_id IS NOT DISTINCT FROM OLD.brand_kit_id
     AND NEW.agent_config IS NOT DISTINCT FROM OLD.agent_config
     AND NEW.am_user_id IS NOT DISTINCT FROM OLD.am_user_id
     AND NEW.editorial_owner_name IS NOT DISTINCT FROM OLD.editorial_owner_name
     AND NEW.interview_date IS NOT DISTINCT FROM OLD.interview_date
     AND NEW.primary_beats IS NOT DISTINCT FROM OLD.primary_beats
     AND NEW.next_refresh_due IS NOT DISTINCT FROM OLD.next_refresh_due
     AND NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at
  THEN
    NEW.version := OLD.version;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  NEW.version := COALESCE(OLD.version, 0) + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: is_staff(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_staff(uid uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE((SELECT is_staff FROM publishers WHERE id = uid), false)
$$;


--
-- Name: is_workspace_approver(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_workspace_approver(p_uid uuid, p_workspace_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM compliance_workspace_approvers
    WHERE approver_id = p_uid
      AND client_workspace_id = p_workspace_id
      AND revoked_at IS NULL
  );
$$;


--
-- Name: FUNCTION is_workspace_approver(p_uid uuid, p_workspace_id uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.is_workspace_approver(p_uid uuid, p_workspace_id uuid) IS 'True iff the publisher holds an active approver grant for the workspace. Used in RLS read policies and the gate RPC separation-of-duties check (KTD5).';


--
-- Name: prevent_avatar_consent_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_avatar_consent_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.consent_given_at IS NOT NULL
     AND NEW.consent_given_at IS DISTINCT FROM OLD.consent_given_at THEN
    RAISE EXCEPTION 'consent_given_at is immutable once set';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_self_grant_approver(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_self_grant_approver() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     AND NEW.approver_id = auth.uid()
     AND NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'Cannot grant the compliance approver role to yourself';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_self_update_full_platform_access(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_self_update_full_platform_access() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Allow if the value isn't changing
  IF OLD.full_platform_access = NEW.full_platform_access THEN
    RETURN NEW;
  END IF;
  -- Block if called by an authenticated user (not service_role)
  IF current_setting('request.jwt.claim.role', true) = 'authenticated' THEN
    RAISE EXCEPTION 'Cannot modify full_platform_access';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_self_update_is_staff(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_self_update_is_staff() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    IF NEW.is_staff IS DISTINCT FROM OLD.is_staff THEN
      RAISE EXCEPTION 'is_staff is not user-mutable; only service_role may flip this column';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: FUNCTION prevent_self_update_is_staff(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.prevent_self_update_is_staff() IS 'BEFORE UPDATE trigger on publishers. Allowlist: only auth.role() = ''service_role'' may change is_staff.';


--
-- Name: prevent_slug_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_slug_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.slug IS DISTINCT FROM NEW.slug THEN
    RAISE EXCEPTION 'Slug cannot be changed after creation';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: promote_master_to_definitive(uuid, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.promote_master_to_definitive(p_lens_id uuid, p_version_id uuid, p_user_id uuid) RETURNS TABLE(status text, definitive_version_id uuid, definitive_at timestamp with time zone, am_name text, previous_definitive_version_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_target_row lens_versions%ROWTYPE;
  v_workspace_id uuid;
  v_previous_definitive_id uuid;
  v_am_name text;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_target_row
    FROM lens_versions
    WHERE id = p_version_id
      AND lens_id = p_lens_id
      AND lens_type = 'master'
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::timestamptz, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_target_row.is_current = false THEN
    RETURN QUERY SELECT 'stale'::text, NULL::uuid, NULL::timestamptz, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_target_row.is_definitive = true THEN
    SELECT COALESCE(display_name, name) INTO v_am_name
      FROM publishers WHERE id = p_user_id;
    RETURN QUERY SELECT 'already_definitive'::text, p_version_id, v_target_row.updated_at, v_am_name, p_version_id;
    RETURN;
  END IF;

  -- AM-required guard (NEW in U6)
  SELECT client_workspace_id INTO v_workspace_id
    FROM lenses WHERE id = p_lens_id;

  IF v_workspace_id IS NOT NULL THEN
    PERFORM 1 FROM client_workspaces
      WHERE id = v_workspace_id AND am_user_id IS NOT NULL;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'no_am'::text, NULL::uuid, NULL::timestamptz, NULL::text, NULL::uuid;
      RETURN;
    END IF;
  END IF;

  SELECT id INTO v_previous_definitive_id
    FROM lens_versions
    WHERE lens_id = p_lens_id
      AND is_definitive = true
    LIMIT 1;

  UPDATE lens_versions
    SET is_definitive = false
    WHERE lens_id = p_lens_id
      AND is_definitive = true;

  UPDATE lens_versions
    SET is_definitive = true
    WHERE id = p_version_id;

  IF v_workspace_id IS NOT NULL THEN
    UPDATE client_workspaces
      SET lens_id = p_lens_id
      WHERE id = v_workspace_id;
  END IF;

  SELECT COALESCE(display_name, name) INTO v_am_name
    FROM publishers WHERE id = p_user_id;

  IF v_workspace_id IS NOT NULL THEN
    INSERT INTO client_workspace_audit_log (
      client_workspace_id, field, old_value, new_value, changed_by
    ) VALUES (
      v_workspace_id,
      'definitive_transition',
      jsonb_build_object('previous_definitive_version_id', v_previous_definitive_id),
      jsonb_build_object(
        'new_definitive_version_id', p_version_id,
        'am_name', v_am_name
      ),
      p_user_id
    );
  END IF;

  RETURN QUERY SELECT 'ok'::text, p_version_id, v_now, v_am_name, v_previous_definitive_id;
END;
$$;


--
-- Name: FUNCTION promote_master_to_definitive(p_lens_id uuid, p_version_id uuid, p_user_id uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.promote_master_to_definitive(p_lens_id uuid, p_version_id uuid, p_user_id uuid) IS 'Atomically promote a Master House Lens version to Definitive. Returns status (ok|not_found|stale|already_definitive|no_am) plus metadata. The no_am status fires when the parent client_workspaces row has am_user_id IS NULL — added in U6 (2026-05-12).';


--
-- Name: refund_avatar_credits(uuid, integer, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_avatar_credits(p_publisher_id uuid, p_amount integer, p_description text DEFAULT 'AI Avatar refund'::text, p_avatar_gen_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Atomic idempotency: scope to publisher to prevent cross-user flips
  IF p_avatar_gen_id IS NOT NULL THEN
    UPDATE public.ai_avatar_generations
    SET credits_refunded = true
    WHERE id = p_avatar_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  UPDATE public.credits
  SET balance = balance + p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  -- related_run_id intentionally NULL (FK to runs; avatars are not runs)
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, NULL, v_new_balance);

  RETURN v_new_balance;
END;
$$;


--
-- Name: refund_credit(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_credit(p_publisher_id uuid, p_run_id uuid DEFAULT NULL::uuid, p_description text DEFAULT 'Generation failed - refund'::text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  UPDATE credits
  SET balance = balance + 1, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  INSERT INTO credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', 1, p_description, p_run_id, v_new_balance);

  RETURN v_new_balance;
END;
$$;


--
-- Name: refund_credits(uuid, integer, text, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_credits(p_publisher_id uuid, p_amount integer, p_description text DEFAULT 'AI Video refund'::text, p_related_id uuid DEFAULT NULL::uuid, p_video_gen_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  -- Guard: prevent negative amounts from deducting via refund
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Atomic idempotency: check + set credits_refunded in one statement
  -- If p_video_gen_id is provided and already refunded, return -1 sentinel
  IF p_video_gen_id IS NOT NULL THEN
    UPDATE public.ai_video_generations
    SET credits_refunded = true
    WHERE id = p_video_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  UPDATE public.credits
  SET balance = balance + p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, p_related_id, v_new_balance);

  RETURN v_new_balance;
END;
$$;


--
-- Name: release_api_lease(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_api_lease(p_scope text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_deleted_count int;
BEGIN
  DELETE FROM public.api_lease_locks WHERE scope = p_scope;
  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
  RETURN v_deleted_count > 0;
END;
$$;


--
-- Name: FUNCTION release_api_lease(p_scope text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.release_api_lease(p_scope text) IS 'Release the lease for the given scope. Returns true if a row was deleted, false if the scope had no active lease (safe inside finally blocks).';


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: editorial_guideline_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editorial_guideline_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    editorial_guideline_id uuid NOT NULL,
    version_number integer NOT NULL,
    json_payload jsonb NOT NULL,
    rendered_markdown text,
    is_current boolean DEFAULT false NOT NULL,
    is_approved boolean DEFAULT false NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    approved_by_name text,
    version_at_approval integer,
    version integer DEFAULT 1 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone
);


--
-- Name: replace_current_editorial_guideline_version(uuid, jsonb, uuid, boolean, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.replace_current_editorial_guideline_version(p_guideline_id uuid, p_json_payload jsonb, p_created_by uuid, p_is_approved boolean DEFAULT false, p_version_number integer DEFAULT NULL::integer) RETURNS public.editorial_guideline_versions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_next_version_number int;
  v_new_row editorial_guideline_versions;
BEGIN
  PERFORM 1 FROM editorial_guidelines
    WHERE id = p_guideline_id
    FOR UPDATE;

  IF p_version_number IS NULL THEN
    SELECT COALESCE(MAX(version_number), 0) + 1
      INTO v_next_version_number
      FROM editorial_guideline_versions
     WHERE editorial_guideline_id = p_guideline_id;
  ELSE
    v_next_version_number := p_version_number;
  END IF;

  UPDATE editorial_guideline_versions
     SET is_current = false
   WHERE editorial_guideline_id = p_guideline_id
     AND is_current = true;

  INSERT INTO editorial_guideline_versions (
    editorial_guideline_id,
    version_number,
    json_payload,
    is_current,
    is_approved,
    version,
    created_by
  ) VALUES (
    p_guideline_id,
    v_next_version_number,
    p_json_payload,
    true,
    p_is_approved,
    1,
    p_created_by
  )
  RETURNING * INTO v_new_row;

  RETURN v_new_row;
END;
$$;


--
-- Name: FUNCTION replace_current_editorial_guideline_version(p_guideline_id uuid, p_json_payload jsonb, p_created_by uuid, p_is_approved boolean, p_version_number integer); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.replace_current_editorial_guideline_version(p_guideline_id uuid, p_json_payload jsonb, p_created_by uuid, p_is_approved boolean, p_version_number integer) IS 'Atomic flip-prior-and-insert sequence for editorial_guideline_versions. Used by rollback (R27) and insertGuidelineVersion to eliminate the zero-is_current window. See C-005.';


--
-- Name: search_brand_knowledge(public.vector, uuid, integer, double precision); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.search_brand_knowledge(query_embedding public.vector, match_user_id uuid, match_count integer DEFAULT 5, match_threshold double precision DEFAULT 0.3) RETURNS TABLE(id uuid, document_id uuid, content text, similarity double precision, metadata jsonb, chunk_index integer, file_name text, file_type text)
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    dc.id,
    dc.document_id,
    dc.content,
    1 - (dc.embedding <=> query_embedding) AS similarity,
    dc.metadata,
    dc.chunk_index,
    bd.file_name,
    bd.file_type
  FROM document_chunks dc
  JOIN brand_documents bd ON bd.id = dc.document_id
  WHERE dc.user_id = match_user_id
    AND bd.status = 'completed'
    AND 1 - (dc.embedding <=> query_embedding) > match_threshold
  ORDER BY dc.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;


--
-- Name: search_news(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.search_news(q text, days integer) RETURNS TABLE(news_id uuid, title text, summary text, category text, date timestamp with time zone, created_at timestamp with time zone, trending_velocity text, image_scrape_url text, "Geo region" text, sonar_vs_grok text, topic_tags text[], rank real)
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  IF days IS NULL OR days < 1 OR days > 90 THEN
    days := 7;
  END IF;

  RETURN QUERY
    SELECT
      n.news_id,
      n.title,
      n.summary,
      n.category,
      n."date",
      n.created_at,
      n.trending_velocity,
      n.image_scrape_url,
      n."Geo region",
      n.sonar_vs_grok,
      n.topic_tags,
      ts_rank_cd(n.search_tsv, websearch_to_tsquery('english', q)) AS rank
    FROM public.news n
    WHERE n.search_tsv @@ websearch_to_tsquery('english', q)
      AND n.source_type = 'editorial'
      AND n."date" >= NOW() - (days || ' days')::interval
    ORDER BY rank DESC, n."date" DESC
    LIMIT 200;
END;
$$;


--
-- Name: set_client_interview_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_client_interview_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: set_content_output_posts_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_content_output_posts_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


--
-- Name: set_editorial_guideline_version_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_editorial_guideline_version_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: story_studio_block_client_writes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.story_studio_block_client_writes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_TABLE_NAME = 'story_shots' THEN
      IF NEW.keyframe_url               IS DISTINCT FROM OLD.keyframe_url
        OR NEW.keyframe_storage_path     IS DISTINCT FROM OLD.keyframe_storage_path
        OR NEW.keyframe_status           IS DISTINCT FROM OLD.keyframe_status
        OR NEW.video_generation_id       IS DISTINCT FROM OLD.video_generation_id
        OR NEW.video_status              IS DISTINCT FROM OLD.video_status
        OR NEW.video_url                 IS DISTINCT FROM OLD.video_url
        OR NEW.video_storage_path        IS DISTINCT FROM OLD.video_storage_path
        OR NEW.stale                     IS DISTINCT FROM OLD.stale
        OR NEW.error_message             IS DISTINCT FROM OLD.error_message
        OR NEW.end_keyframe_url          IS DISTINCT FROM OLD.end_keyframe_url
        OR NEW.end_keyframe_storage_path IS DISTINCT FROM OLD.end_keyframe_storage_path
        OR NEW.end_keyframe_status       IS DISTINCT FROM OLD.end_keyframe_status
        OR NEW.motion_board_url          IS DISTINCT FROM OLD.motion_board_url
        OR NEW.motion_board_path         IS DISTINCT FROM OLD.motion_board_path
        OR NEW.copyright_refined         IS DISTINCT FROM OLD.copyright_refined
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_TABLE_NAME = 'story_reference_assets' THEN
      IF NEW.image_url      IS DISTINCT FROM OLD.image_url
        OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
        OR NEW.status       IS DISTINCT FROM OLD.status
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_TABLE_NAME = 'story_scenes' THEN
      IF NEW.stale                   IS DISTINCT FROM OLD.stale
        OR NEW.narration_audio_url    IS DISTINCT FROM OLD.narration_audio_url
        OR NEW.narration_storage_path IS DISTINCT FROM OLD.narration_storage_path
        OR NEW.narration_status       IS DISTINCT FROM OLD.narration_status
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: touch_api_key_last_used(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.touch_api_key_last_used(p_key_hash text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.api_keys
  set last_used_at = now()
  where key_hash = p_key_hash and revoked_at is null;
end;
$$;


--
-- Name: try_acquire_api_lease(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.try_acquire_api_lease(p_scope text, p_ttl_seconds integer DEFAULT 360) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_inserted_count int;
BEGIN
  DELETE FROM public.api_lease_locks
   WHERE scope = p_scope
     AND acquired_at < now() - make_interval(secs => p_ttl_seconds);

  INSERT INTO public.api_lease_locks (scope, acquired_at)
  VALUES (p_scope, now())
  ON CONFLICT (scope) DO NOTHING;

  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  RETURN v_inserted_count > 0;
END;
$$;


--
-- Name: FUNCTION try_acquire_api_lease(p_scope text, p_ttl_seconds integer); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.try_acquire_api_lease(p_scope text, p_ttl_seconds integer) IS 'Try to acquire a row-level lease on the given scope. Returns true if acquired, false if already held within the ttl window. Stale leases (acquired_at < now() - ttl) are taken over automatically. Default ttl 360s.';


--
-- Name: try_claim_post_upload(uuid, uuid, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.try_claim_post_upload(p_publisher_id uuid, p_content_output_id uuid, p_platform text, p_post_type text DEFAULT NULL::text, p_payload jsonb DEFAULT NULL::jsonb) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_affected INTEGER;
BEGIN
  INSERT INTO content_output_posts (
    publisher_id,
    content_output_id,
    platform,
    method,
    status,
    error_message,
    post_type,
    payload
  )
  VALUES (
    p_publisher_id,
    p_content_output_id,
    p_platform,
    'api',
    'uploading',
    NULL,
    p_post_type,
    p_payload
  )
  ON CONFLICT (content_output_id, platform) DO UPDATE
    SET status        = 'uploading',
        error_message = NULL,
        publisher_id  = EXCLUDED.publisher_id,
        method        = 'api',
        post_type     = COALESCE(EXCLUDED.post_type, content_output_posts.post_type),
        payload       = COALESCE(EXCLUDED.payload,   content_output_posts.payload)
    WHERE content_output_posts.status NOT IN ('uploading', 'completed');

  GET DIAGNOSTICS v_affected = ROW_COUNT;
  RETURN v_affected > 0;
END;
$$;


--
-- Name: update_figma_templates_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_figma_templates_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
   NEW.updated_at = now(); RETURN NEW; END; $$;


--
-- Name: update_updated_at_column(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


--
-- Name: update_workspace_content_stats(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_workspace_content_stats() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  ws_id uuid;
  old_status text;
  new_status text;
BEGIN
  -- Determine the workspace_id and status change
  IF TG_OP = 'INSERT' THEN
    ws_id := NEW.client_workspace_id;
    new_status := NEW.review_status;
    old_status := NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    ws_id := COALESCE(NEW.client_workspace_id, OLD.client_workspace_id);
    new_status := NEW.review_status;
    old_status := OLD.review_status;
  ELSIF TG_OP = 'DELETE' THEN
    ws_id := OLD.client_workspace_id;
    old_status := OLD.review_status;
    new_status := NULL;
  END IF;

  -- Skip if no workspace assigned
  IF ws_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Skip if status didn't change on UPDATE
  IF TG_OP = 'UPDATE' AND old_status = new_status THEN
    RETURN NEW;
  END IF;

  -- Upsert stats row
  INSERT INTO public.workspace_content_stats (workspace_id)
    VALUES (ws_id)
    ON CONFLICT (workspace_id) DO NOTHING;

  -- Decrement old status count
  IF old_status IS NOT NULL THEN
    EXECUTE format(
      'UPDATE public.workspace_content_stats SET %I = GREATEST(%I - 1, 0), updated_at = now() WHERE workspace_id = $1',
      old_status || '_count', old_status || '_count'
    ) USING ws_id;
  END IF;

  -- Increment new status count
  IF new_status IS NOT NULL THEN
    EXECUTE format(
      'UPDATE public.workspace_content_stats SET %I = %I + 1, updated_at = now() WHERE workspace_id = $1',
      new_status || '_count', new_status || '_count'
    ) USING ws_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$_$;


--
-- Name: video_engagement_set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.video_engagement_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


--
-- Name: video_overlay_fields_valid(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.video_overlay_fields_valid(fields jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    AS $$
DECLARE
  kv record;
BEGIN
  IF fields IS NULL THEN
    RETURN true;
  END IF;
  IF jsonb_typeof(fields) <> 'object' THEN
    RETURN false;
  END IF;
  FOR kv IN SELECT key, value FROM jsonb_each(fields) LOOP
    IF jsonb_typeof(kv.value) <> 'object' THEN
      RETURN false;
    END IF;
    IF NOT (kv.value ? 'type') THEN
      RETURN false;
    END IF;
    IF NOT (kv.value->>'type' IN ('text', 'footage')) THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;


--
-- Name: agency_leads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agency_leads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    company text,
    service_interest text,
    budget text,
    message text,
    source text DEFAULT 'agency-site'::text NOT NULL
);


--
-- Name: agent_conversations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    title text
);


--
-- Name: agent_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    role text NOT NULL,
    message_type text DEFAULT 'text'::text NOT NULL,
    content text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT agent_messages_message_type_check CHECK ((message_type = ANY (ARRAY['text'::text, 'status'::text, 'content_preview'::text, 'structured_choice'::text, 'error'::text, 'tool_call'::text]))),
    CONSTRAINT agent_messages_role_check CHECK ((role = ANY (ARRAY['user'::text, 'agent'::text, 'system'::text])))
);


--
-- Name: agent_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    triggered_by uuid NOT NULL,
    trigger_type text NOT NULL,
    conversation_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    task_type text NOT NULL,
    input jsonb DEFAULT '{}'::jsonb NOT NULL,
    output jsonb,
    error text,
    steps jsonb DEFAULT '[]'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT agent_tasks_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'executing'::text, 'paused'::text, 'completed'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT agent_tasks_trigger_type_check CHECK ((trigger_type = ANY (ARRAY['chat'::text, 'automation'::text, 'cron'::text])))
);


--
-- Name: ai_avatar_generations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_avatar_generations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    avatar_source text NOT NULL,
    preset_id text,
    portrait_url text,
    heygen_image_key text,
    heygen_audio_asset_id text,
    voice_slug text NOT NULL,
    script text NOT NULL,
    audio_duration_sec integer,
    final_duration_sec integer,
    credits_charged integer DEFAULT 0 NOT NULL,
    credits_refunded boolean DEFAULT false NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    external_task_id text,
    storage_path text,
    video_url text,
    thumbnail_url text,
    reupload_status text,
    completed_via text,
    error_code text,
    error_message text,
    consent_given_at timestamp with time zone,
    processing_started_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT ai_avatar_consent_required CHECK (((avatar_source <> 'upload'::text) OR (consent_given_at IS NOT NULL))),
    CONSTRAINT ai_avatar_generations_audio_duration_sec_check CHECK (((audio_duration_sec IS NULL) OR (audio_duration_sec > 0))),
    CONSTRAINT ai_avatar_generations_avatar_source_check CHECK ((avatar_source = ANY (ARRAY['preset'::text, 'upload'::text, 'generated'::text]))),
    CONSTRAINT ai_avatar_generations_completed_via_check CHECK (((completed_via IS NULL) OR (completed_via = ANY (ARRAY['poll'::text, 'webhook'::text])))),
    CONSTRAINT ai_avatar_generations_credits_charged_check CHECK ((credits_charged >= 0)),
    CONSTRAINT ai_avatar_generations_error_code_check CHECK (((error_code IS NULL) OR (error_code = ANY (ARRAY['retryable'::text, 'content_reject'::text, 'provider'::text, 'timeout'::text])))),
    CONSTRAINT ai_avatar_generations_script_check CHECK (((char_length(script) >= 1) AND (char_length(script) <= 900))),
    CONSTRAINT ai_avatar_generations_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'downloading'::text, 'completed'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT ai_avatar_processing_clock CHECK (((status <> ALL (ARRAY['processing'::text, 'downloading'::text])) OR (processing_started_at IS NOT NULL)))
);


--
-- Name: ai_image_generations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_image_generations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    prompt text NOT NULL,
    negative_prompt text,
    size text DEFAULT '2K'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    image_url text,
    reference_image_url text,
    batch_id uuid,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    model text DEFAULT 'seedream-5-0-260128'::text NOT NULL,
    quality text,
    source text,
    CONSTRAINT ai_image_generations_model_check CHECK ((model = ANY (ARRAY['seedream-5-0-260128'::text, 'gpt-image-2'::text]))),
    CONSTRAINT ai_image_generations_negative_prompt_check CHECK ((char_length(negative_prompt) <= 500)),
    CONSTRAINT ai_image_generations_prompt_check CHECK (((char_length(prompt) >= 1) AND (char_length(prompt) <= 1000))),
    CONSTRAINT ai_image_generations_quality_check CHECK (((quality IS NULL) OR (quality = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text])))),
    CONSTRAINT ai_image_generations_size_check CHECK ((size = ANY (ARRAY['2K'::text, '1:1'::text, '9:16'::text, '16:9'::text, '1024x1024'::text, '1024x1536'::text, '1536x1024'::text, '720x1440'::text, '1440x720'::text]))),
    CONSTRAINT ai_image_generations_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: COLUMN ai_image_generations.source; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.ai_image_generations.source IS 'Origin feature (NULL = ai-images page; ''story-studio'' = Story Studio). History queries filter on this.';


--
-- Name: ai_video_generations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_video_generations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    prompt text NOT NULL,
    negative_prompt text,
    model text NOT NULL,
    options jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    external_task_id text,
    storage_path text,
    video_url text,
    duration_sec integer,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    credit_cost integer DEFAULT 0 NOT NULL,
    credits_refunded boolean DEFAULT false NOT NULL,
    storage_provider text DEFAULT 'supabase'::text NOT NULL,
    parent_video_id uuid,
    client_workspace_id uuid,
    account_index integer,
    completed_via text,
    provider_video_url text,
    reupload_status text,
    reupload_completed_at timestamp with time zone,
    processing_started_at timestamp with time zone,
    provider text DEFAULT 'byteplus'::text NOT NULL,
    source text,
    story_shot_id uuid,
    gen_retry_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT ai_video_generations_model_check CHECK ((model = ANY (ARRAY['seedance-1-5'::text, 'seedance-2-0'::text, 'seedance-2-0-fast'::text, 'wan-2-6-t2v'::text, 'wan2.7-t2v'::text, 'wan2.7-i2v'::text, 'wan2.7-r2v'::text, 'happyhorse-1.0-t2v'::text, 'happyhorse-1.0-i2v'::text, 'happyhorse-1.0-r2v'::text, 'happyhorse-1.0-video-edit'::text, 'happyhorse-1.1-t2v'::text, 'happyhorse-1.1-i2v'::text, 'happyhorse-1.1-r2v'::text, 'gemini-omni-flash'::text]))),
    CONSTRAINT ai_video_generations_negative_prompt_check CHECK ((char_length(negative_prompt) <= 500)),
    CONSTRAINT ai_video_generations_prompt_check CHECK (((char_length(prompt) >= 1) AND (char_length(prompt) <= 5000))),
    CONSTRAINT ai_video_generations_provider_check CHECK ((provider = ANY (ARRAY['byteplus'::text, 'dashscope'::text, 'google'::text]))),
    CONSTRAINT ai_video_generations_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'downloading'::text, 'completed'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT ai_video_gens_storage_provider_check CHECK ((storage_provider = ANY (ARRAY['supabase'::text, 'tos'::text]))),
    CONSTRAINT chk_provider_video_url_not_empty CHECK (((provider_video_url IS NULL) OR (provider_video_url <> ''::text))),
    CONSTRAINT chk_reupload_status CHECK (((reupload_status IS NULL) OR (reupload_status = ANY (ARRAY['pending'::text, 'uploading'::text, 'completed'::text, 'failed'::text]))))
);


--
-- Name: COLUMN ai_video_generations.source; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.ai_video_generations.source IS 'Origin feature (NULL = ai-videos page; ''story-studio'' = Story Studio). History queries filter on this.';


--
-- Name: api_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.api_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    name text NOT NULL,
    prefix text NOT NULL,
    key_hash text NOT NULL,
    scopes text[] DEFAULT ARRAY['videos:read'::text, 'videos:write'::text] NOT NULL,
    last_used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone
);


--
-- Name: TABLE api_keys; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.api_keys IS 'Public API keys for /api/v1/* surface. Only the hash is stored.';


--
-- Name: COLUMN api_keys.prefix; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.api_keys.prefix IS 'First 12 chars of the raw key — for UI display only, not used for auth.';


--
-- Name: COLUMN api_keys.key_hash; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.api_keys.key_hash IS 'SHA-256 hex of the raw key. Lookup field for auth middleware.';


--
-- Name: api_lease_locks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.api_lease_locks (
    scope text NOT NULL,
    acquired_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE api_lease_locks; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.api_lease_locks IS 'Row-level lease table backing withAdvisoryLock in src/lib/api/advisory-lock.ts. One row per held lease. acquire = INSERT ON CONFLICT DO NOTHING via try_acquire_api_lease(scope, ttl_seconds). release = DELETE via release_api_lease(scope). Survives PostgREST connection-pool routing (the bug that motivated migrating off pg_try_advisory_lock). Stale leases auto-recover via the ttl_seconds takeover path inside try_acquire_api_lease.';


--
-- Name: COLUMN api_lease_locks.scope; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.api_lease_locks.scope IS 'Opaque lease key — typically stringified output of hashLockKey() from src/lib/api/advisory-lock.ts. PRIMARY KEY enforces "at most one holder per scope".';


--
-- Name: COLUMN api_lease_locks.acquired_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.api_lease_locks.acquired_at IS 'Wall-clock acquire time. Used by try_acquire_api_lease for stale-lease takeover when the prior holder did not call release_api_lease.';


--
-- Name: artifacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artifacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    artifact_type text NOT NULL,
    content jsonb NOT NULL,
    prompt_version_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    version_number integer DEFAULT 1 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    superseded_at timestamp with time zone
);


--
-- Name: COLUMN artifacts.version_number; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.artifacts.version_number IS 'Version number for this artifact (1, 2, 3, etc). Increments on regeneration.';


--
-- Name: COLUMN artifacts.is_active; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.artifacts.is_active IS 'Whether this version is currently active and should be used for downstream generation.';


--
-- Name: COLUMN artifacts.superseded_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.artifacts.superseded_at IS 'Timestamp when this version was replaced by a newer version.';


--
-- Name: automations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.automations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'paused'::text NOT NULL,
    schedule_type text NOT NULL,
    schedule_time time without time zone,
    timezone text DEFAULT 'UTC'::text,
    selection_criteria jsonb DEFAULT '{}'::jsonb NOT NULL,
    format_spec_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    last_run_at timestamp with time zone,
    next_run_at timestamp with time zone,
    run_count integer DEFAULT 0,
    lens_id uuid,
    schedule_days integer[],
    video_type_id uuid,
    client_workspace_id uuid,
    CONSTRAINT automations_schedule_type_check CHECK ((schedule_type = ANY (ARRAY['hourly'::text, 'daily'::text, 'weekly'::text]))),
    CONSTRAINT automations_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text])))
);


--
-- Name: COLUMN automations.video_type_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.automations.video_type_id IS 'Optional video type preference for automated video generation (presenter/voiceover/kinetic)';


--
-- Name: brand_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brand_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    file_name text NOT NULL,
    file_type text NOT NULL,
    file_size integer,
    storage_path text,
    source_url text,
    status text DEFAULT 'pending'::text NOT NULL,
    error_message text,
    chunk_count integer DEFAULT 0,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    client_workspace_id uuid,
    CONSTRAINT brand_documents_file_type_check CHECK ((file_type = ANY (ARRAY['pdf'::text, 'docx'::text, 'url'::text, 'youtube'::text, 'image'::text, 'pptx'::text]))),
    CONSTRAINT brand_documents_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: brand_kits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brand_kits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    colors jsonb DEFAULT '{"text": "#1F2937", "accent": "#3B82F6", "primary": "#000000", "secondary": "#666666", "background": "#FFFFFF"}'::jsonb,
    templates jsonb DEFAULT '[]'::jsonb,
    guidelines text,
    avatar_url text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    cloned_voice_id uuid,
    client_workspace_id uuid
);


--
-- Name: brand_memory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brand_memory (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    key text NOT NULL,
    value text NOT NULL,
    source_document_id uuid,
    category text DEFAULT 'general'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: client_interviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_interviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid NOT NULL,
    am_user_id uuid,
    interview_date timestamp with time zone,
    transcript text,
    interview_question_set jsonb DEFAULT '{}'::jsonb NOT NULL,
    captured_answers jsonb DEFAULT '{}'::jsonb NOT NULL,
    field_origin_flags jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone
);


--
-- Name: TABLE client_interviews; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.client_interviews IS 'One row per interview session for a client_workspace. Refresh cycles add new rows, never overwrite. Staff-only access via createStaffWorkspaceClient.';


--
-- Name: COLUMN client_interviews.transcript; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_interviews.transcript IS 'Raw interview transcript (nullable when manual). Sanitized before AI calls via sanitizeTranscript in U6.';


--
-- Name: COLUMN client_interviews.interview_question_set; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_interviews.interview_question_set IS 'JSONB snapshot of the AM-finalised questions for THIS session.';


--
-- Name: COLUMN client_interviews.captured_answers; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_interviews.captured_answers IS 'JSONB with the six section fields plus additional_notes.';


--
-- Name: COLUMN client_interviews.field_origin_flags; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_interviews.field_origin_flags IS 'Per-field boolean — true when auto-extracted from transcript.';


--
-- Name: client_workspace_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_workspace_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid NOT NULL,
    field text NOT NULL,
    old_value jsonb,
    new_value jsonb,
    changed_by uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT client_workspace_audit_log_field_check CHECK ((field = ANY (ARRAY['am_user_id'::text, 'editorial_owner_name'::text, 'next_refresh_due'::text, 'definitive_transition'::text, 'editorial_guideline_generated'::text, 'editorial_guideline_approved'::text, 'editorial_guideline_rolled_back'::text])))
);


--
-- Name: TABLE client_workspace_audit_log; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.client_workspace_audit_log IS 'Append-only audit trail for a small set of client_workspaces fields. No UPDATE / DELETE policies — rows are immutable from the authenticated role.';


--
-- Name: COLUMN client_workspace_audit_log.field; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspace_audit_log.field IS 'Which client_workspaces-related event was recorded. Original four cover workspaces metadata changes; the three editorial_guideline_* values cover the editorial-guideline pipeline (generation, approval, rollback).';


--
-- Name: client_workspaces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_workspaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    lens_id uuid,
    brand_kit_id uuid,
    agent_config jsonb DEFAULT '{}'::jsonb,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    archived_at timestamp with time zone,
    am_user_id uuid,
    editorial_owner_name text,
    interview_date timestamp with time zone,
    primary_beats text[] DEFAULT '{}'::text[] NOT NULL,
    next_refresh_due date,
    updated_by uuid,
    version integer DEFAULT 1 NOT NULL,
    sample_inputs jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: COLUMN client_workspaces.am_user_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspaces.am_user_id IS 'Internal A47 account manager assigned to this client. References publishers(id). Nullable on creation; required before the Master Lens can be made definitive.';


--
-- Name: COLUMN client_workspaces.editorial_owner_name; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspaces.editorial_owner_name IS 'Free-text name of the client-side editorial owner (external party — no FK).';


--
-- Name: COLUMN client_workspaces.interview_date; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspaces.interview_date IS 'Denormalized from the most recent client_interviews row so the Clients index can sort/filter by interview recency without a join.';


--
-- Name: COLUMN client_workspaces.primary_beats; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspaces.primary_beats IS 'Editorial beats this client publishes against (e.g. {politics, climate}). Used for filtering on the Clients CRM table.';


--
-- Name: COLUMN client_workspaces.next_refresh_due; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspaces.next_refresh_due IS 'Date when the House Lens for this client should be reviewed / refreshed. Drives the refresh-reminder pill on the Clients index.';


--
-- Name: COLUMN client_workspaces.updated_by; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspaces.updated_by IS 'Publisher who most recently mutated this row (set by application code; distinct from created_by which is immutable).';


--
-- Name: COLUMN client_workspaces.version; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspaces.version IS 'Optimistic-locking counter. Incremented by trg_increment_client_workspace_version on every UPDATE. Clients send the last-seen version on mutation requests so concurrent writes can be detected and rejected.';


--
-- Name: COLUMN client_workspaces.sample_inputs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.client_workspaces.sample_inputs IS 'Raw writing samples (string[]) pasted into the Sample step before lens generation. Persisted so the AM does not have to re-paste after a page reload.';


--
-- Name: cloned_voices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cloned_voices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    name text NOT NULL,
    dashscope_voice_id text,
    dashscope_model text DEFAULT 'qwen3-tts-vc-2026-01-22'::text NOT NULL,
    preferred_name text NOT NULL,
    status text DEFAULT 'registering'::text NOT NULL,
    ref_audio_path text,
    ref_text text,
    sample_duration_seconds real,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cloned_voices_status_check CHECK ((status = ANY (ARRAY['registering'::text, 'ready'::text, 'failed'::text])))
);


--
-- Name: compliance_approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    compliance_piece_id uuid NOT NULL,
    client_workspace_id uuid NOT NULL,
    approver_id uuid NOT NULL,
    approver_name text NOT NULL,
    ruleset_snapshot_id uuid NOT NULL,
    approved_artifact_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    superseded_at timestamp with time zone,
    superseded_reason text
);


--
-- Name: TABLE compliance_approvals; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_approvals IS 'Binding human approval records. The approver must hold the workspace approver role and differ from creator + last editor (separation of duties) — enforced inside the atomic gate RPC (U2/U4), not the route. approver_name snapshotted (hard-fail if unresolved). Rejections live in the audit log. Superseded when a queued/approved piece is edited (R5).';


--
-- Name: compliance_audit_chain_head; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_audit_chain_head (
    client_workspace_id uuid NOT NULL,
    last_seq bigint DEFAULT 0 NOT NULL,
    last_entry_hash text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    checkpoint_seq bigint DEFAULT 0 NOT NULL,
    checkpoint_entry_hash text,
    checkpoint_at timestamp with time zone,
    full_verified_at timestamp with time zone
);


--
-- Name: TABLE compliance_audit_chain_head; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_audit_chain_head IS 'One row per workspace; FOR UPDATE-locked by the append RPC to serialize appends and derive a linear seq.';


--
-- Name: compliance_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid NOT NULL,
    seq bigint NOT NULL,
    prev_hash text NOT NULL,
    entry_hash text NOT NULL,
    payload_hmac text NOT NULL,
    hmac_key_version integer NOT NULL,
    hmac_schema_version integer NOT NULL,
    compliance_piece_id uuid,
    action text NOT NULL,
    decision text,
    actor_id uuid,
    ruleset_snapshot_id uuid,
    rendered_output_hash text,
    content jsonb NOT NULL,
    content_canonical text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE compliance_audit_log; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_audit_log IS 'Hash-chained, tamper-evident, append-only compliance audit trail (R6). payload_hmac app-computed; entry_hash = sha256(prev_hash || seq || payload_hmac) derived in the RPC. content_canonical is the exact signed bytes (verify over these, not the jsonb round-trip). Retained >=6yr; WORM-anchored independently.';


--
-- Name: compliance_pieces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_pieces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid NOT NULL,
    content_output_id uuid,
    created_by uuid NOT NULL,
    last_editor_id uuid,
    status text DEFAULT 'draft'::text NOT NULL,
    language text DEFAULT 'en'::text NOT NULL,
    ruleset_snapshot_id uuid,
    approved_artifact_hash text,
    current_approval_id uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT compliance_pieces_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'disclaimer_injected'::text, 'advisory_checked'::text, 'in_approval_queue'::text, 'approved'::text, 'rejected'::text, 'publishing'::text, 'published'::text, 'partially_published'::text, 'publish_failed'::text, 'retracted'::text, 'not_regulated'::text, 'legacy_exempt'::text])))
);


--
-- Name: TABLE compliance_pieces; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_pieces IS 'Per content piece compliance gate state (HTD spine). Bound server-side + immutably to its client_workspace at generation; never read from a request body (KTD7). Regulated-ness DERIVES from the workspace jurisdiction, not this row — the not_regulated/legacy_exempt sentinel can never be set in a jurisdiction-configured workspace (laundering guard).';


--
-- Name: compliance_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ruleset_id uuid NOT NULL,
    jurisdiction text NOT NULL,
    format text,
    category text,
    rule_type text NOT NULL,
    pattern text,
    disclaimer_text text,
    severity text DEFAULT 'warn'::text NOT NULL,
    overridable boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT compliance_rules_payload_chk CHECK ((((rule_type = 'prohibited_phrase'::text) AND (pattern IS NOT NULL)) OR ((rule_type = 'required_disclaimer'::text) AND (disclaimer_text IS NOT NULL)))),
    CONSTRAINT compliance_rules_rule_type_check CHECK ((rule_type = ANY (ARRAY['prohibited_phrase'::text, 'required_disclaimer'::text]))),
    CONSTRAINT compliance_rules_severity_check CHECK ((severity = ANY (ARRAY['warn'::text, 'fail'::text])))
);


--
-- Name: TABLE compliance_rules; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_rules IS 'Dimension-keyed rules (jurisdiction x format x category). format/category NULL => applies to all. prohibited_phrase (advisory flag, never auto-blocks) or required_disclaimer (injected as a structurally protected block, U3).';


--
-- Name: compliance_ruleset_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_ruleset_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid NOT NULL,
    jurisdiction text NOT NULL,
    resolved_rules jsonb NOT NULL,
    baseline_ruleset_id uuid,
    override_ruleset_id uuid,
    content_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE compliance_ruleset_snapshots; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_ruleset_snapshots IS 'Immutable resolved-ruleset snapshot pinned to a compliance approval (R3). Captures the rules + disclaimers in force at approval, so a later ruleset edit cannot change an approved record. ON DELETE RESTRICT — retained for the regulatory window.';


--
-- Name: compliance_rulesets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_rulesets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid,
    jurisdiction text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    label text,
    is_current boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE compliance_rulesets; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_rulesets IS 'Versioned ruleset container. client_workspace_id NULL => A47 baseline (regulatory minima). Per-workspace rows tighten/add but never relax baseline rules flagged overridable=false (enforced in the resolver, U3).';


--
-- Name: compliance_workspace_approvers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_workspace_approvers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid NOT NULL,
    approver_id uuid NOT NULL,
    role text DEFAULT 'compliance_officer'::text NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT compliance_workspace_approvers_role_check CHECK ((role = ANY (ARRAY['compliance_officer'::text, 'mlro'::text])))
);


--
-- Name: TABLE compliance_workspace_approvers; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_workspace_approvers IS 'Workspace-scoped binding-approver role (compliance officer / MLRO), DISTINCT from publishers.is_staff (KTD5). Provisioning is service-role only in v1.0; the self-grant trigger blocks granting the role to oneself even if a self-serve INSERT policy lands later.';


--
-- Name: compliance_workspace_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_workspace_config (
    client_workspace_id uuid NOT NULL,
    jurisdiction text,
    regulator text,
    data_residency_region text,
    brand_pack_ready boolean DEFAULT false NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE compliance_workspace_config; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.compliance_workspace_config IS 'Per client_workspace finance/compliance config. jurisdiction IS NOT NULL => the workspace is regulated and every bound content piece must clear the gate. brand_pack_ready + jurisdiction + >=1 approver are the three first-post preconditions (R14).';


--
-- Name: content_output_posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_output_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    content_output_id uuid NOT NULL,
    platform text NOT NULL,
    method text DEFAULT 'api'::text NOT NULL,
    status text NOT NULL,
    external_id text,
    url text,
    error_message text,
    payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    post_type text,
    CONSTRAINT content_output_posts_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'uploading'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: content_outputs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_outputs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    content jsonb NOT NULL,
    regeneration_feedback text,
    version_number integer DEFAULT 1 NOT NULL,
    is_current boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    status text,
    carousel_structure jsonb,
    carousel_copy jsonb,
    infographic_image jsonb,
    generated_image_urls jsonb,
    audio_file jsonb,
    video_url text,
    video_status text,
    video_progress smallint DEFAULT 0,
    video_stage text,
    hero_image jsonb,
    client_workspace_id uuid,
    review_status text DEFAULT 'draft'::text,
    confidence_score numeric,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    rejection_reason text,
    language text DEFAULT 'en'::text NOT NULL,
    CONSTRAINT content_outputs_review_status_check CHECK ((review_status = ANY (ARRAY['draft'::text, 'pending_review'::text, 'approved'::text, 'rejected'::text, 'published'::text])))
);


--
-- Name: COLUMN content_outputs.carousel_structure; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.content_outputs.carousel_structure IS 'Stores template assignments and structure for carousel formats (slide positions, template IDs, word limits)';


--
-- Name: COLUMN content_outputs.carousel_copy; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.content_outputs.carousel_copy IS 'Stores actual copy content for each carousel slide (headlines, body text, word counts)';


--
-- Name: COLUMN content_outputs.infographic_image; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.content_outputs.infographic_image IS 'Stores metadata for Gemini-generated infographic images including URL, prompt, model info, and generation stats';


--
-- Name: COLUMN content_outputs.hero_image; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.content_outputs.hero_image IS 'Auto-generated editorial hero image for text content formats. JSONB with status, image_url, storage_path, prompt_used, model, mime_type, generated_at, error fields.';


--
-- Name: COLUMN content_outputs.language; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.content_outputs.language IS 'BCP-47-ish content language for the generated artifact. v1.0 emits en; forward-compatible for later locales (ar/ur, Phase D). Constant default => existing rows backfill to en with no table rewrite.';


--
-- Name: credit_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credit_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    type text NOT NULL,
    amount integer NOT NULL,
    description text,
    related_run_id uuid,
    stripe_payment_id text,
    balance_after integer NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    workspace_id uuid,
    dedupe_id uuid,
    CONSTRAINT credit_transactions_type_check CHECK ((type = ANY (ARRAY['purchase'::text, 'deduction'::text, 'bonus'::text, 'refund'::text])))
);


--
-- Name: credits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    balance integer DEFAULT 1000 NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    user_email text,
    user_name text,
    CONSTRAINT credits_balance_ceiling CHECK ((balance <= 100000))
);


--
-- Name: TABLE credits; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.credits IS 'Realtime-published via supabase_realtime. Every column of the new row is shipped to the owning browser session on UPDATE (RLS-filtered to auth.uid() = publisher_id). Do NOT add columns containing sensitive data (e.g. stripe_customer_id, admin_note, fraud_flag) without first dropping this table from the publication.';


--
-- Name: credits_with_user; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.credits_with_user WITH (security_invoker='true') AS
 SELECT c.id,
    c.publisher_id,
    c.balance,
    c.created_at,
    c.updated_at,
    u.email,
    COALESCE((u.raw_user_meta_data ->> 'full_name'::text), (u.raw_user_meta_data ->> 'name'::text), ''::text) AS name
   FROM (public.credits c
     JOIN auth.users u ON ((u.id = c.publisher_id)));


--
-- Name: document_chunks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_chunks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    user_id uuid NOT NULL,
    content text NOT NULL,
    embedding public.vector(1536),
    chunk_index integer NOT NULL,
    char_start integer,
    char_end integer,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: editorial_guidelines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editorial_guidelines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone
);


--
-- Name: TABLE editorial_guidelines; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.editorial_guidelines IS 'Parent row for the per-client editorial guideline. One active row per client_workspace; versions live in editorial_guideline_versions. archived_at is reserved for future soft-delete (unused in v1).';


--
-- Name: COLUMN editorial_guidelines.archived_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.editorial_guidelines.archived_at IS 'Nullable timestamp for future soft-delete; unused in v1. The partial unique index on (client_workspace_id) excludes archived rows so future re-creation after archive is possible without dropping the constraint.';


--
-- Name: feed_articles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_articles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source text,
    source_url text,
    title text,
    summary text,
    jurisdiction text,
    published_at timestamp with time zone,
    embedding public.vector(1536),
    cluster_id uuid,
    embed_status text DEFAULT 'pending'::text NOT NULL,
    cluster_status text DEFAULT 'pending'::text NOT NULL,
    credibility numeric DEFAULT 0.5 NOT NULL,
    velocity numeric DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT feed_articles_cluster_status_check CHECK ((cluster_status = ANY (ARRAY['pending'::text, 'clustered'::text]))),
    CONSTRAINT feed_articles_embed_status_check CHECK ((embed_status = ANY (ARRAY['pending'::text, 'embedded'::text, 'failed'::text])))
);


--
-- Name: TABLE feed_articles; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.feed_articles IS 'SHARED ingested feed source items. embed_status + cluster_status drive the staged feed-embed/feed-cluster crons. source_url UNIQUE for idempotent ingest. Staff-read only.';


--
-- Name: feed_cluster_centroids; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_cluster_centroids (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    jurisdiction text,
    centroid public.vector(1536),
    member_count integer DEFAULT 1 NOT NULL,
    window_start timestamp with time zone,
    last_updated timestamp with time zone DEFAULT now() NOT NULL,
    label text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE feed_cluster_centroids; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.feed_cluster_centroids IS 'SHARED dedup centroids for the daily ideation feed (one per emerging story). centroid is the running mean of member embeddings; window_start time-windows clusters so prior days never absorb today''s articles (R11). Staff-read only.';


--
-- Name: feed_idea_cards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_idea_cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid NOT NULL,
    cluster_id uuid NOT NULL,
    lane text,
    score numeric,
    relevance_reasoning text,
    trend_signal text,
    credibility numeric,
    compliance_flag text,
    localized_angle text,
    for_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT feed_idea_cards_compliance_flag_check CHECK ((compliance_flag = ANY (ARRAY['clear'::text, 'amber'::text, 'hard_gated'::text]))),
    CONSTRAINT feed_idea_cards_lane_check CHECK ((lane = ANY (ARRAY['trending'::text, 'local_angle'::text, 'calendar'::text, 'evergreen'::text])))
);


--
-- Name: TABLE feed_idea_cards; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.feed_idea_cards IS 'PER-WORKSPACE surfaced feed ideas (built in U8 from shared centroids). RLS read = staff OR workspace approver. UNIQUE (workspace, cluster, day) so a daily rebuild upserts. compliance_flag is the U3 pre-screen verdict.';


--
-- Name: figma_template_layers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.figma_template_layers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id uuid NOT NULL,
    layer_key text NOT NULL,
    layer_order integer DEFAULT 0 NOT NULL,
    name text NOT NULL,
    layer_type text NOT NULL,
    x integer DEFAULT 0 NOT NULL,
    y integer DEFAULT 0 NOT NULL,
    width integer DEFAULT 0 NOT NULL,
    height integer DEFAULT 0 NOT NULL,
    opacity double precision DEFAULT 1.0 NOT NULL,
    rotation double precision DEFAULT 0 NOT NULL,
    visible boolean DEFAULT true NOT NULL,
    requires_input boolean DEFAULT false NOT NULL,
    input_name text,
    asset_url text,
    clip_mask_url text,
    fill_color text,
    border_radius integer DEFAULT 0,
    gradient_stops jsonb,
    font_family text,
    font_weight integer,
    font_size integer,
    text_color text,
    text_align text,
    line_height double precision,
    letter_spacing double precision,
    text_content text,
    min_words integer,
    max_words integer,
    max_characters integer,
    clip_bounds jsonb,
    CONSTRAINT chk_layer_type CHECK ((layer_type = ANY (ARRAY['text'::text, 'image'::text, 'decorative'::text, 'overlay'::text, 'shape'::text]))),
    CONSTRAINT chk_text_align CHECK (((text_align IS NULL) OR (text_align = ANY (ARRAY['left'::text, 'center'::text, 'right'::text]))))
);


--
-- Name: figma_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.figma_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    name text NOT NULL,
    template_slug text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    background_type text DEFAULT 'none'::text NOT NULL,
    background_color text,
    background_stops jsonb,
    preview_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_background_type CHECK ((background_type = ANY (ARRAY['none'::text, 'solid'::text, 'gradient'::text])))
);


--
-- Name: format_specs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.format_specs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    format text NOT NULL,
    spec_name text NOT NULL,
    spec_details jsonb,
    is_active boolean DEFAULT true
);


--
-- Name: investor_inquiries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.investor_inquiries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    firm text,
    role text,
    message text,
    source text DEFAULT 'investors-page'::text NOT NULL
);


--
-- Name: TABLE investor_inquiries; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.investor_inquiries IS 'Inbound investor inquiries from the public /investors page. Written only by the server action via the service role. RLS is enabled with no policies, so anon/authenticated cannot read or write; the team reads via the Supabase SQL editor (service role).';


--
-- Name: lens_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lens_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lens_id uuid NOT NULL,
    version_number integer DEFAULT 1 NOT NULL,
    json_payload jsonb,
    is_current boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    is_definitive boolean DEFAULT false,
    created_by uuid,
    lens_type text DEFAULT 'qa'::text NOT NULL,
    CONSTRAINT lens_versions_lens_type_check CHECK ((lens_type = ANY (ARRAY['sample'::text, 'qa'::text, 'master'::text])))
);


--
-- Name: COLUMN lens_versions.is_current; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lens_versions.is_current IS 'True iff this version is the latest draft for its lens_id+lens_type. Saver flips prior rows to false before inserting a new is_current=true row.';


--
-- Name: COLUMN lens_versions.is_definitive; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lens_versions.is_definitive IS 'True iff this version is the currently-promoted Definitive version for its lens_id. At most one row per lens_id should have is_definitive=true; flipped atomically by promote_master_to_definitive().';


--
-- Name: COLUMN lens_versions.created_by; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lens_versions.created_by IS 'Publisher who created this version. Null on legacy backfilled rows; required for new rows authored after the Clients section ships.';


--
-- Name: COLUMN lens_versions.lens_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lens_versions.lens_type IS 'Which kind of lens this version belongs to. ''qa'' is the legacy default; ''sample'' and ''master'' added for the Clients pipeline.';


--
-- Name: lenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    name text DEFAULT 'My House Lens'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    archived_at timestamp with time zone,
    client_workspace_id uuid,
    lens_type text,
    CONSTRAINT lenses_lens_type_check CHECK (((lens_type IS NULL) OR (lens_type = ANY (ARRAY['sample'::text, 'qa'::text, 'master'::text]))))
);


--
-- Name: COLUMN lenses.client_workspace_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lenses.client_workspace_id IS 'NULL for legacy operator-scoped lenses. Set on lenses created by the Clients pipeline; combined with lens_type uniquely identifies the lens.';


--
-- Name: COLUMN lenses.lens_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lenses.lens_type IS 'NULL for legacy operator-scoped lenses. One of sample/qa/master for the Clients pipeline. Matches lens_versions.lens_type.';


--
-- Name: news; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.news (
    news_id uuid DEFAULT gen_random_uuid() NOT NULL,
    id bigint,
    date timestamp with time zone DEFAULT now(),
    title text NOT NULL,
    category text,
    summary text,
    sources jsonb DEFAULT '[]'::jsonb,
    editor_approved boolean DEFAULT false,
    trending_velocity text,
    news_origin text,
    explainer text,
    context text,
    signal text,
    image_scrape_url text,
    sonar_pro_check text,
    grok_check text,
    sonar_vs_grok text,
    deep_research_article text,
    specific_time text,
    podcast_text text,
    "Geo region" text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    blurb text,
    source_type text DEFAULT 'editorial'::text,
    publisher_id uuid,
    search_keyword text,
    original_url text,
    article_detail_json jsonb,
    topic_tags text[],
    search_tsv tsvector GENERATED ALWAYS AS ((((setweight(to_tsvector('english'::regconfig, COALESCE(title, ''::text)), 'A'::"char") || setweight(to_tsvector('english'::regconfig, COALESCE(summary, ''::text)), 'B'::"char")) || setweight(to_tsvector('english'::regconfig, COALESCE(category, ''::text)), 'C'::"char")) || setweight(to_tsvector('english'::regconfig, public.immutable_array_to_text(topic_tags)), 'C'::"char"))) STORED
);


--
-- Name: COLUMN news.blurb; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.news.blurb IS '30 word max blurb content based off the summary';


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    related_run_id uuid,
    related_automation_id uuid,
    preview_data jsonb DEFAULT '{}'::jsonb,
    is_read boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT notifications_type_check CHECK ((type = ANY (ARRAY['automation_complete'::text, 'automation_failed'::text, 'system'::text])))
);


--
-- Name: podcast_episode_articles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.podcast_episode_articles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    episode_id uuid NOT NULL,
    news_id uuid NOT NULL,
    display_order integer DEFAULT 0 NOT NULL
);


--
-- Name: podcast_episodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.podcast_episodes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    lens_version_id uuid,
    category text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    script_json jsonb,
    storage_path text,
    error_message text,
    host_voice text DEFAULT 'Cherry'::text NOT NULL,
    guest_voice text DEFAULT 'Neil'::text NOT NULL,
    tts_provider text DEFAULT 'dashscope'::text NOT NULL,
    word_count integer,
    estimated_duration_seconds integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT podcast_episodes_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'generating_script'::text, 'synthesizing_audio'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: presenter_backgrounds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.presenter_backgrounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid,
    slug text NOT NULL,
    name text NOT NULL,
    description text,
    thumbnail_url text,
    prompt_fragment text NOT NULL,
    is_active boolean DEFAULT true,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: presenter_composites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.presenter_composites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    presenter_id uuid NOT NULL,
    background_id uuid NOT NULL,
    composite_url text NOT NULL,
    is_active boolean DEFAULT true
);


--
-- Name: presenters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.presenters (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid,
    slug text NOT NULL,
    name text NOT NULL,
    gender text NOT NULL,
    default_voice text NOT NULL,
    video_prompt_base text NOT NULL,
    negative_prompt text DEFAULT ''::text NOT NULL,
    thumbnail_url text,
    is_active boolean DEFAULT true,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    heygen_image_key text,
    heygen_talking_photo_id text,
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT presenters_gender_check CHECK ((gender = ANY (ARRAY['male'::text, 'female'::text]))),
    CONSTRAINT presenters_slug_format CHECK ((slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$'::text))
);


--
-- Name: prompt_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.prompt_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    prompt_name text NOT NULL,
    version_number integer DEFAULT 1 NOT NULL,
    template text NOT NULL,
    is_current boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: publishers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publishers (
    id uuid NOT NULL,
    display_name text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    bio text,
    name text,
    interests jsonb DEFAULT '[]'::jsonb,
    phone text,
    timezone text DEFAULT 'America/Los_Angeles'::text,
    avatar_url text,
    avatar_color_index integer DEFAULT 0,
    default_lens_id uuid,
    default_format text,
    brand_synthesis jsonb,
    full_platform_access boolean DEFAULT false NOT NULL,
    is_staff boolean DEFAULT false NOT NULL
);


--
-- Name: COLUMN publishers.full_platform_access; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.publishers.full_platform_access IS 'When true, user sees the full sidebar and can access all platform features. When false, user sees only AI Videos, AI Images, Settings, Help. New sign-ups default to false. Existing users were set to true on migration.';


--
-- Name: COLUMN publishers.is_staff; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.publishers.is_staff IS 'When true, the user is an A47 staff member and can access internal-only surfaces such as /dashboard/clients (Clients section + House Lens pipeline). Defaults to false. Only service_role can flip this column — a BEFORE UPDATE trigger blocks the authenticated role.';


--
-- Name: rag_query_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rag_query_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    query_text text NOT NULL,
    results_count integer DEFAULT 0,
    top_similarity double precision,
    run_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    lens_version_id uuid NOT NULL,
    format_spec_id uuid NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    selected_angle_index integer,
    selected_style_index integer,
    created_at timestamp with time zone DEFAULT now(),
    completed_at timestamp with time zone,
    news_id uuid,
    automation_id uuid,
    video_type_id uuid,
    skip_reason text,
    presenter_id uuid,
    background_id uuid,
    voice_name text,
    brand_context_cache text,
    client_workspace_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb
);


--
-- Name: saved_articles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saved_articles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    article_id uuid NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: social_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    platform text NOT NULL,
    connected boolean DEFAULT false,
    platform_user_id text,
    platform_username text,
    connected_at timestamp with time zone,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    client_workspace_id uuid,
    postforme_account_id text,
    CONSTRAINT social_connections_platform_check CHECK ((platform = ANY (ARRAY['facebook'::text, 'x'::text, 'linkedin'::text, 'instagram'::text, 'youtube'::text, 'tiktok'::text])))
);


--
-- Name: COLUMN social_connections.client_workspace_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.social_connections.client_workspace_id IS 'NULL = the operator''s own self-serve connection. Non-NULL = a connection held ON BEHALF OF that client workspace. Carried through the OAuth `state` param and written by /api/social/callback — the sole writer.';


--
-- Name: story_episodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.story_episodes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    publisher_id uuid NOT NULL,
    episode_number integer DEFAULT 1 NOT NULL,
    current_step text DEFAULT 'idea'::text NOT NULL,
    beat_sheet jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    positions jsonb,
    motion_board_url text,
    motion_board_path text,
    brief jsonb,
    CONSTRAINT story_episodes_beat_sheet_check CHECK (((beat_sheet IS NULL) OR (pg_column_size(beat_sheet) < 262144))),
    CONSTRAINT story_episodes_brief_check CHECK (((brief IS NULL) OR (pg_column_size(brief) < 65536))),
    CONSTRAINT story_episodes_current_step_check CHECK ((current_step = ANY (ARRAY['idea'::text, 'brief'::text, 'beats'::text, 'script'::text, 'references'::text, 'storyboard'::text, 'shots'::text, 'done'::text]))),
    CONSTRAINT story_episodes_episode_number_check CHECK ((episode_number > 0))
);


--
-- Name: story_projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.story_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    name text NOT NULL,
    genre text NOT NULL,
    idea_text text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    sub_genre text,
    visual_style text,
    language text,
    generate_audio boolean DEFAULT true NOT NULL,
    aspect_ratio text DEFAULT '9:16'::text NOT NULL,
    narration_voice jsonb,
    sub_genre_guidance text,
    CONSTRAINT story_projects_aspect_ratio_check CHECK ((aspect_ratio = ANY (ARRAY['9:16'::text, '16:9'::text, '1:1'::text]))),
    CONSTRAINT story_projects_genre_check CHECK ((genre = ANY (ARRAY['brand_story'::text, 'ugc_ad'::text, 'fictional_drama'::text]))),
    CONSTRAINT story_projects_idea_text_check CHECK (((char_length(idea_text) >= 10) AND (char_length(idea_text) <= 50000))),
    CONSTRAINT story_projects_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100)))
);


--
-- Name: story_reference_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.story_reference_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    publisher_id uuid NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    description text NOT NULL,
    image_url text,
    storage_path text,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT story_reference_assets_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 2000))),
    CONSTRAINT story_reference_assets_kind_check CHECK ((kind = ANY (ARRAY['character'::text, 'environment'::text, 'style'::text]))),
    CONSTRAINT story_reference_assets_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100))),
    CONSTRAINT story_reference_assets_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'generating'::text, 'ready'::text, 'failed'::text])))
);


--
-- Name: story_scenes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.story_scenes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    episode_id uuid NOT NULL,
    publisher_id uuid NOT NULL,
    scene_number integer NOT NULL,
    description text,
    script_text text,
    stale boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    narration_audio_url text,
    narration_storage_path text,
    narration_status text DEFAULT 'none'::text NOT NULL,
    CONSTRAINT story_scenes_description_check CHECK (((description IS NULL) OR (char_length(description) <= 2000))),
    CONSTRAINT story_scenes_narration_status_check CHECK ((narration_status = ANY (ARRAY['none'::text, 'generating'::text, 'ready'::text, 'failed'::text]))),
    CONSTRAINT story_scenes_scene_number_check CHECK ((scene_number > 0)),
    CONSTRAINT story_scenes_script_text_check CHECK (((script_text IS NULL) OR (char_length(script_text) <= 10000)))
);


--
-- Name: story_shot_references; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.story_shot_references (
    shot_id uuid NOT NULL,
    reference_asset_id uuid NOT NULL,
    "position" integer NOT NULL,
    CONSTRAINT story_shot_references_position_check CHECK ((("position" >= 1) AND ("position" <= 4)))
);


--
-- Name: story_shots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.story_shots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scene_id uuid NOT NULL,
    episode_id uuid NOT NULL,
    publisher_id uuid NOT NULL,
    shot_number integer NOT NULL,
    vin_role text,
    duration_sec integer DEFAULT 5 NOT NULL,
    image_prompt text,
    video_prompt text,
    keyframe_url text,
    keyframe_storage_path text,
    keyframe_status text DEFAULT 'none'::text NOT NULL,
    video_generation_id uuid,
    video_status text DEFAULT 'none'::text NOT NULL,
    video_url text,
    video_storage_path text,
    stale boolean DEFAULT false NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    render_model text,
    copyright_refined boolean DEFAULT false NOT NULL,
    continuity_anchor boolean DEFAULT true NOT NULL,
    motion_board_url text,
    motion_board_path text,
    transition text DEFAULT 'cut'::text NOT NULL,
    end_image_prompt text,
    end_keyframe_url text,
    end_keyframe_storage_path text,
    end_keyframe_status text DEFAULT 'none'::text NOT NULL,
    motion_board_status text DEFAULT 'none'::text NOT NULL,
    camera_move text,
    CONSTRAINT story_shots_duration_sec_check CHECK (((duration_sec >= 4) AND (duration_sec <= 15))),
    CONSTRAINT story_shots_end_keyframe_status_check CHECK ((end_keyframe_status = ANY (ARRAY['none'::text, 'generating'::text, 'ready'::text, 'approved'::text, 'failed'::text]))),
    CONSTRAINT story_shots_image_prompt_check CHECK (((image_prompt IS NULL) OR (char_length(image_prompt) <= 1000))),
    CONSTRAINT story_shots_keyframe_status_check CHECK ((keyframe_status = ANY (ARRAY['none'::text, 'generating'::text, 'ready'::text, 'approved'::text, 'failed'::text]))),
    CONSTRAINT story_shots_shot_number_check CHECK ((shot_number > 0)),
    CONSTRAINT story_shots_transition_check CHECK ((transition = ANY (ARRAY['cut'::text, 'continuous'::text, 'match_cut'::text]))),
    CONSTRAINT story_shots_video_prompt_check CHECK (((video_prompt IS NULL) OR (char_length(video_prompt) <= 5000))),
    CONSTRAINT story_shots_video_status_check CHECK ((video_status = ANY (ARRAY['none'::text, 'queued'::text, 'rendering'::text, 'completed'::text, 'failed'::text]))),
    CONSTRAINT story_shots_vin_role_check CHECK (((vin_role IS NULL) OR (vin_role = ANY (ARRAY['open_loop'::text, 'credibility'::text, 'escalation'::text, 'payoff'::text]))))
);


--
-- Name: system_template_layers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_template_layers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id uuid NOT NULL,
    layer_key text NOT NULL,
    layer_order integer DEFAULT 0 NOT NULL,
    name text NOT NULL,
    layer_type text NOT NULL,
    x integer DEFAULT 0 NOT NULL,
    y integer DEFAULT 0 NOT NULL,
    width integer DEFAULT 0 NOT NULL,
    height integer DEFAULT 0 NOT NULL,
    opacity double precision DEFAULT 1.0 NOT NULL,
    rotation double precision DEFAULT 0 NOT NULL,
    visible boolean DEFAULT true NOT NULL,
    requires_input boolean DEFAULT false NOT NULL,
    input_name text,
    asset_url text,
    clip_mask_url text,
    fill_color text,
    border_radius integer DEFAULT 0,
    gradient_stops jsonb,
    font_family text,
    font_weight integer,
    font_size integer,
    text_color text,
    text_align text,
    line_height double precision,
    letter_spacing double precision,
    text_content text,
    min_words integer,
    max_words integer,
    max_characters integer,
    clip_bounds jsonb
);


--
-- Name: system_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    template_slug text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    background_type text DEFAULT 'none'::text NOT NULL,
    background_color text,
    background_stops jsonb,
    preview_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.templates (
    id text NOT NULL,
    name text NOT NULL,
    category text NOT NULL,
    requires_image boolean DEFAULT false,
    figma_node_id text,
    layout_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    layer_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    text_limits jsonb DEFAULT '{}'::jsonb NOT NULL,
    input_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    usage_notes text,
    updated_at timestamp with time zone DEFAULT now(),
    status text DEFAULT 'PARTIAL'::text,
    selection_criteria jsonb
);


--
-- Name: tts_voices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tts_voices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    gender text NOT NULL,
    description text,
    sample_url text,
    is_active boolean DEFAULT true,
    CONSTRAINT tts_voices_gender_check CHECK ((gender = ANY (ARRAY['male'::text, 'female'::text])))
);


--
-- Name: ugc_reels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ugc_reels (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    reel_format text NOT NULL,
    avatar_generation_id uuid,
    voice_audio_path text,
    script text NOT NULL,
    reel_spec jsonb,
    broll_generation_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    music_track_id text,
    aspect_ratio text DEFAULT '9:16'::text NOT NULL,
    status text DEFAULT 'deriving'::text NOT NULL,
    warnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    product_image_url text,
    source_url text,
    CONSTRAINT ugc_reels_reel_format_check CHECK ((reel_format = ANY (ARRAY['ugc_ad'::text, 'faceless'::text, 'paper_explainer'::text]))),
    CONSTRAINT ugc_reels_status_check CHECK ((status = ANY (ARRAY['deriving'::text, 'generating_assets'::text, 'awaiting_review'::text, 'ready'::text, 'failed'::text])))
);


--
-- Name: user_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    email_notifications boolean DEFAULT true,
    content_alerts boolean DEFAULT true,
    weekly_digest boolean DEFAULT false,
    automation_rule text DEFAULT 'ask_everytime'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT user_preferences_automation_rule_check CHECK ((automation_rule = ANY (ARRAY['ask_everytime'::text, 'notify_everytime'::text, 'dont_ask'::text])))
);


--
-- Name: user_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    publisher_id uuid NOT NULL,
    figma_template_id text NOT NULL,
    name text,
    preview_url text,
    created_at timestamp with time zone DEFAULT now(),
    storage_bucket text DEFAULT 'figma_templates'::text,
    client_workspace_id uuid
);


--
-- Name: vid_skill_brand_pack_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vid_skill_brand_pack_audit (
    id bigint NOT NULL,
    action text NOT NULL,
    brand_id text NOT NULL,
    brand_version text,
    actor text NOT NULL,
    ts timestamp with time zone DEFAULT now() NOT NULL,
    meta jsonb,
    meta_hash text GENERATED ALWAYS AS (encode(sha256(((meta)::text)::bytea), 'hex'::text)) STORED,
    CONSTRAINT vid_skill_brand_pack_audit_action_check CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'offboard'::text, 'manifest_write'::text, 'waiver_granted'::text])))
);


--
-- Name: TABLE vid_skill_brand_pack_audit; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.vid_skill_brand_pack_audit IS 'Immutable audit log for vid_skill brand pack lifecycle events. Manifest atomicity is git-push-based. Never add UPDATE or DELETE policies — append-only.';


--
-- Name: vid_skill_brand_pack_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.vid_skill_brand_pack_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: vid_skill_brand_pack_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.vid_skill_brand_pack_audit_id_seq OWNED BY public.vid_skill_brand_pack_audit.id;


--
-- Name: video_ae_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_ae_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    editor_name text NOT NULL,
    video_slug text NOT NULL,
    session_id uuid,
    template_name text,
    snapshot_type text NOT NULL,
    layers_data jsonb NOT NULL,
    layer_count integer,
    diff_summary text,
    CONSTRAINT video_ae_snapshots_snapshot_type_check CHECK ((snapshot_type = ANY (ARRAY['before'::text, 'after'::text])))
);


--
-- Name: video_checkpoint_decisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_checkpoint_decisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    session_id uuid,
    editor_name text NOT NULL,
    step_name text NOT NULL,
    proposed_value text,
    decision text NOT NULL,
    edited_value text,
    edit_description text
);


--
-- Name: video_engagement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_engagement (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    video_path text NOT NULL,
    status text DEFAULT 'pending'::text,
    composite_score double precision,
    peak_score double precision,
    dead_spots integer DEFAULT 0,
    error_message text,
    duration_seconds double precision,
    scored_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT video_engagement_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'scoring'::text, 'done'::text, 'error'::text])))
);


--
-- Name: video_overlay_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_overlay_templates (
    id text NOT NULL,
    name text NOT NULL,
    description text,
    category text DEFAULT 'overlay'::text NOT NULL,
    tags text[] DEFAULT '{}'::text[],
    preview_url text,
    thumbnail_url text,
    dimensions jsonb DEFAULT '{}'::jsonb NOT NULL,
    duration real,
    fps real,
    fields jsonb DEFAULT '{}'::jsonb,
    fonts_required text[] DEFAULT '{}'::text[],
    source text DEFAULT 'custom'::text,
    aep_bucket_path text NOT NULL,
    file_size_bytes bigint,
    content_hash text,
    schema_version integer DEFAULT 1,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    preview_video_url text,
    CONSTRAINT fields_shape_check CHECK (public.video_overlay_fields_valid(fields)),
    CONSTRAINT video_overlay_templates_category_check CHECK ((category = ANY (ARRAY['overlay'::text, 'caption'::text, 'transition'::text, 'intro'::text, 'outro'::text]))),
    CONSTRAINT video_overlay_templates_status_check CHECK ((status = ANY (ARRAY['active'::text, 'deprecated'::text, 'draft'::text])))
);


--
-- Name: video_post_pipeline_edits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_post_pipeline_edits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    session_id uuid,
    editor_name text NOT NULL,
    original_clip_count integer,
    current_clip_count integer,
    clips_added text[],
    clips_removed text[],
    clips_reordered boolean,
    track_changes jsonb,
    original_duration_seconds numeric,
    current_duration_seconds numeric,
    edit_summary text
);


--
-- Name: video_session_feedback; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_session_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    editor_name text NOT NULL,
    session_date date DEFAULT CURRENT_DATE,
    template_used text,
    mode_used text,
    completed boolean,
    ease_of_use integer,
    output_quality integer,
    what_broke text,
    what_they_wanted text,
    steps_completed text[],
    errors_encountered text[],
    duration_minutes integer,
    heygen_cost_estimate numeric,
    video_slug text,
    video_topic text,
    article_url text,
    presenter_name text DEFAULT 'ali'::text,
    format_preset text DEFAULT 'news-standard'::text,
    CONSTRAINT video_session_feedback_ease_of_use_check CHECK (((ease_of_use >= 1) AND (ease_of_use <= 5))),
    CONSTRAINT video_session_feedback_output_quality_check CHECK (((output_quality >= 1) AND (output_quality <= 5)))
);


--
-- Name: video_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    description text,
    command text NOT NULL,
    default_flags jsonb DEFAULT '{}'::jsonb,
    supports_presenter boolean DEFAULT true,
    supports_voice boolean DEFAULT true,
    preview_video_url text,
    preview_image_url text,
    status text DEFAULT 'active'::text,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT video_templates_status_check CHECK ((status = ANY (ARRAY['active'::text, 'beta'::text, 'inactive'::text])))
);


--
-- Name: video_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    description text,
    icon text DEFAULT 'video'::text,
    worker_mode text NOT NULL,
    storyboard_rules text NOT NULL,
    expander_rules text NOT NULL,
    scene_config jsonb DEFAULT '{}'::jsonb,
    is_active boolean DEFAULT true,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: video_voices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_voices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    elevenlabs_voice_id text NOT NULL,
    elevenlabs_model text DEFAULT 'eleven_multilingual_v2'::text,
    sample_url text,
    created_by uuid,
    is_default boolean DEFAULT false,
    status text DEFAULT 'active'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    verified boolean DEFAULT false,
    CONSTRAINT video_voices_slug_format CHECK ((slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$'::text)),
    CONSTRAINT video_voices_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))
);


--
-- Name: videos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.videos (
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    avatar text,
    platform character varying,
    title text,
    news_id uuid,
    user_id uuid,
    video_url text NOT NULL,
    status text DEFAULT 'processing'::text,
    thumbnail_url text,
    heygen_video_id text,
    aspect_ratio text,
    language text,
    voice_id text,
    script_text text
);


--
-- Name: voice_samples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voice_samples (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    voice_id text NOT NULL,
    voice_label text NOT NULL,
    slug text NOT NULL,
    provider text DEFAULT 'dashscope'::text NOT NULL,
    model text NOT NULL,
    gender text NOT NULL,
    description text NOT NULL,
    sample_text text NOT NULL,
    instructions_prompt text NOT NULL,
    storage_bucket text DEFAULT 'voice-samples'::text NOT NULL,
    storage_path text NOT NULL,
    public_url text NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: workspace_content_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_content_stats (
    workspace_id uuid NOT NULL,
    draft_count integer DEFAULT 0,
    pending_review_count integer DEFAULT 0,
    approved_count integer DEFAULT 0,
    published_count integer DEFAULT 0,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: workspace_cost_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_cost_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_workspace_id uuid,
    actor_user_id uuid,
    provider text NOT NULL,
    operation text NOT NULL,
    cost_usd numeric(12,6) NOT NULL,
    external_id text,
    task_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workspace_cost_ledger_cost_usd_check CHECK ((cost_usd >= (0)::numeric))
);


--
-- Name: TABLE workspace_cost_ledger; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.workspace_cost_ledger IS 'Provider AND Trigger.dev compute spend, attributed to a client workspace. Records for margin; does not enforce. U22''s per-task spend ceiling reads this — and it must count provider = ''trigger'' rows, or the brake is blind to the resource the durable runtime uncaps. Staff-readable, service-role-writable, anon denied.';


--
-- Name: vid_skill_brand_pack_audit id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vid_skill_brand_pack_audit ALTER COLUMN id SET DEFAULT nextval('public.vid_skill_brand_pack_audit_id_seq'::regclass);


--
-- Name: agency_leads agency_leads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agency_leads
    ADD CONSTRAINT agency_leads_pkey PRIMARY KEY (id);


--
-- Name: agent_conversations agent_conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_conversations
    ADD CONSTRAINT agent_conversations_pkey PRIMARY KEY (id);


--
-- Name: agent_messages agent_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_messages
    ADD CONSTRAINT agent_messages_pkey PRIMARY KEY (id);


--
-- Name: agent_tasks agent_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_pkey PRIMARY KEY (id);


--
-- Name: ai_avatar_generations ai_avatar_generations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_avatar_generations
    ADD CONSTRAINT ai_avatar_generations_pkey PRIMARY KEY (id);


--
-- Name: ai_image_generations ai_image_generations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_image_generations
    ADD CONSTRAINT ai_image_generations_pkey PRIMARY KEY (id);


--
-- Name: ai_video_generations ai_video_generations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_video_generations
    ADD CONSTRAINT ai_video_generations_pkey PRIMARY KEY (id);


--
-- Name: api_keys api_keys_key_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_key_hash_key UNIQUE (key_hash);


--
-- Name: api_keys api_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_pkey PRIMARY KEY (id);


--
-- Name: api_lease_locks api_lease_locks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_lease_locks
    ADD CONSTRAINT api_lease_locks_pkey PRIMARY KEY (scope);


--
-- Name: artifacts artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT artifacts_pkey PRIMARY KEY (id);


--
-- Name: automations automations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_pkey PRIMARY KEY (id);


--
-- Name: brand_documents brand_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_documents
    ADD CONSTRAINT brand_documents_pkey PRIMARY KEY (id);


--
-- Name: brand_kits brand_kits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_kits
    ADD CONSTRAINT brand_kits_pkey PRIMARY KEY (id);


--
-- Name: brand_kits brand_kits_publisher_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_kits
    ADD CONSTRAINT brand_kits_publisher_id_key UNIQUE (publisher_id);


--
-- Name: brand_memory brand_memory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_memory
    ADD CONSTRAINT brand_memory_pkey PRIMARY KEY (id);


--
-- Name: client_interviews client_interviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_interviews
    ADD CONSTRAINT client_interviews_pkey PRIMARY KEY (id);


--
-- Name: client_workspace_audit_log client_workspace_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspace_audit_log
    ADD CONSTRAINT client_workspace_audit_log_pkey PRIMARY KEY (id);


--
-- Name: client_workspaces client_workspaces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspaces
    ADD CONSTRAINT client_workspaces_pkey PRIMARY KEY (id);


--
-- Name: client_workspaces client_workspaces_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspaces
    ADD CONSTRAINT client_workspaces_slug_key UNIQUE (slug);


--
-- Name: cloned_voices cloned_voices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cloned_voices
    ADD CONSTRAINT cloned_voices_pkey PRIMARY KEY (id);


--
-- Name: compliance_approvals compliance_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_approvals
    ADD CONSTRAINT compliance_approvals_pkey PRIMARY KEY (id);


--
-- Name: compliance_audit_chain_head compliance_audit_chain_head_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_audit_chain_head
    ADD CONSTRAINT compliance_audit_chain_head_pkey PRIMARY KEY (client_workspace_id);


--
-- Name: compliance_audit_log compliance_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_audit_log
    ADD CONSTRAINT compliance_audit_log_pkey PRIMARY KEY (id);


--
-- Name: compliance_pieces compliance_pieces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_pieces
    ADD CONSTRAINT compliance_pieces_pkey PRIMARY KEY (id);


--
-- Name: compliance_rules compliance_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_rules
    ADD CONSTRAINT compliance_rules_pkey PRIMARY KEY (id);


--
-- Name: compliance_ruleset_snapshots compliance_ruleset_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_ruleset_snapshots
    ADD CONSTRAINT compliance_ruleset_snapshots_pkey PRIMARY KEY (id);


--
-- Name: compliance_rulesets compliance_rulesets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_rulesets
    ADD CONSTRAINT compliance_rulesets_pkey PRIMARY KEY (id);


--
-- Name: compliance_workspace_approvers compliance_workspace_approvers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_workspace_approvers
    ADD CONSTRAINT compliance_workspace_approvers_pkey PRIMARY KEY (id);


--
-- Name: compliance_workspace_config compliance_workspace_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_workspace_config
    ADD CONSTRAINT compliance_workspace_config_pkey PRIMARY KEY (client_workspace_id);


--
-- Name: content_output_posts content_output_posts_content_output_id_platform_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_output_posts
    ADD CONSTRAINT content_output_posts_content_output_id_platform_key UNIQUE (content_output_id, platform);


--
-- Name: content_output_posts content_output_posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_output_posts
    ADD CONSTRAINT content_output_posts_pkey PRIMARY KEY (id);


--
-- Name: content_outputs content_outputs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_outputs
    ADD CONSTRAINT content_outputs_pkey PRIMARY KEY (id);


--
-- Name: credit_transactions credit_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_pkey PRIMARY KEY (id);


--
-- Name: credits credits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credits
    ADD CONSTRAINT credits_pkey PRIMARY KEY (id);


--
-- Name: credits credits_publisher_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credits
    ADD CONSTRAINT credits_publisher_id_key UNIQUE (publisher_id);


--
-- Name: document_chunks document_chunks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_chunks
    ADD CONSTRAINT document_chunks_pkey PRIMARY KEY (id);


--
-- Name: editorial_guideline_versions editorial_guideline_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_guideline_versions
    ADD CONSTRAINT editorial_guideline_versions_pkey PRIMARY KEY (id);


--
-- Name: editorial_guideline_versions editorial_guideline_versions_version_number_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_guideline_versions
    ADD CONSTRAINT editorial_guideline_versions_version_number_unique UNIQUE (editorial_guideline_id, version_number);


--
-- Name: editorial_guidelines editorial_guidelines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_guidelines
    ADD CONSTRAINT editorial_guidelines_pkey PRIMARY KEY (id);


--
-- Name: feed_articles feed_articles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_articles
    ADD CONSTRAINT feed_articles_pkey PRIMARY KEY (id);


--
-- Name: feed_articles feed_articles_source_url_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_articles
    ADD CONSTRAINT feed_articles_source_url_key UNIQUE (source_url);


--
-- Name: feed_cluster_centroids feed_cluster_centroids_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_cluster_centroids
    ADD CONSTRAINT feed_cluster_centroids_pkey PRIMARY KEY (id);


--
-- Name: feed_idea_cards feed_idea_cards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_idea_cards
    ADD CONSTRAINT feed_idea_cards_pkey PRIMARY KEY (id);


--
-- Name: figma_template_layers figma_template_layers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.figma_template_layers
    ADD CONSTRAINT figma_template_layers_pkey PRIMARY KEY (id);


--
-- Name: figma_template_layers figma_template_layers_template_id_layer_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.figma_template_layers
    ADD CONSTRAINT figma_template_layers_template_id_layer_key_key UNIQUE (template_id, layer_key);


--
-- Name: figma_templates figma_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.figma_templates
    ADD CONSTRAINT figma_templates_pkey PRIMARY KEY (id);


--
-- Name: figma_templates figma_templates_publisher_id_template_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.figma_templates
    ADD CONSTRAINT figma_templates_publisher_id_template_slug_key UNIQUE (publisher_id, template_slug);


--
-- Name: format_specs format_specs_format_spec_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.format_specs
    ADD CONSTRAINT format_specs_format_spec_name_key UNIQUE (format, spec_name);


--
-- Name: format_specs format_specs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.format_specs
    ADD CONSTRAINT format_specs_pkey PRIMARY KEY (id);


--
-- Name: investor_inquiries investor_inquiries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.investor_inquiries
    ADD CONSTRAINT investor_inquiries_pkey PRIMARY KEY (id);


--
-- Name: lens_versions lens_versions_lens_id_version_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lens_versions
    ADD CONSTRAINT lens_versions_lens_id_version_number_key UNIQUE (lens_id, version_number);


--
-- Name: lens_versions lens_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lens_versions
    ADD CONSTRAINT lens_versions_pkey PRIMARY KEY (id);


--
-- Name: lenses lenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lenses
    ADD CONSTRAINT lenses_pkey PRIMARY KEY (id);


--
-- Name: news news_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news
    ADD CONSTRAINT news_pkey PRIMARY KEY (news_id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: podcast_episode_articles podcast_episode_articles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.podcast_episode_articles
    ADD CONSTRAINT podcast_episode_articles_pkey PRIMARY KEY (id);


--
-- Name: podcast_episodes podcast_episodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.podcast_episodes
    ADD CONSTRAINT podcast_episodes_pkey PRIMARY KEY (id);


--
-- Name: presenter_backgrounds presenter_backgrounds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenter_backgrounds
    ADD CONSTRAINT presenter_backgrounds_pkey PRIMARY KEY (id);


--
-- Name: presenter_backgrounds presenter_backgrounds_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenter_backgrounds
    ADD CONSTRAINT presenter_backgrounds_slug_key UNIQUE (slug);


--
-- Name: presenter_composites presenter_composites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenter_composites
    ADD CONSTRAINT presenter_composites_pkey PRIMARY KEY (id);


--
-- Name: presenter_composites presenter_composites_presenter_id_background_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenter_composites
    ADD CONSTRAINT presenter_composites_presenter_id_background_id_key UNIQUE (presenter_id, background_id);


--
-- Name: presenters presenters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenters
    ADD CONSTRAINT presenters_pkey PRIMARY KEY (id);


--
-- Name: presenters presenters_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenters
    ADD CONSTRAINT presenters_slug_key UNIQUE (slug);


--
-- Name: prompt_versions prompt_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.prompt_versions
    ADD CONSTRAINT prompt_versions_pkey PRIMARY KEY (id);


--
-- Name: prompt_versions prompt_versions_prompt_name_version_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.prompt_versions
    ADD CONSTRAINT prompt_versions_prompt_name_version_number_key UNIQUE (prompt_name, version_number);


--
-- Name: publishers publishers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publishers
    ADD CONSTRAINT publishers_pkey PRIMARY KEY (id);


--
-- Name: rag_query_logs rag_query_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rag_query_logs
    ADD CONSTRAINT rag_query_logs_pkey PRIMARY KEY (id);


--
-- Name: runs runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_pkey PRIMARY KEY (id);


--
-- Name: saved_articles saved_articles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_articles
    ADD CONSTRAINT saved_articles_pkey PRIMARY KEY (id);


--
-- Name: saved_articles saved_articles_user_id_article_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_articles
    ADD CONSTRAINT saved_articles_user_id_article_id_key UNIQUE (user_id, article_id);


--
-- Name: videos saved_videos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT saved_videos_pkey PRIMARY KEY (id);


--
-- Name: social_connections social_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_connections
    ADD CONSTRAINT social_connections_pkey PRIMARY KEY (id);


--
-- Name: social_connections social_connections_publisher_workspace_platform_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_connections
    ADD CONSTRAINT social_connections_publisher_workspace_platform_key UNIQUE NULLS NOT DISTINCT (publisher_id, client_workspace_id, platform);


--
-- Name: story_episodes story_episodes_id_publisher_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_episodes
    ADD CONSTRAINT story_episodes_id_publisher_id_key UNIQUE (id, publisher_id);


--
-- Name: story_episodes story_episodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_episodes
    ADD CONSTRAINT story_episodes_pkey PRIMARY KEY (id);


--
-- Name: story_episodes story_episodes_project_id_episode_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_episodes
    ADD CONSTRAINT story_episodes_project_id_episode_number_key UNIQUE (project_id, episode_number);


--
-- Name: story_projects story_projects_id_publisher_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_projects
    ADD CONSTRAINT story_projects_id_publisher_id_key UNIQUE (id, publisher_id);


--
-- Name: story_projects story_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_projects
    ADD CONSTRAINT story_projects_pkey PRIMARY KEY (id);


--
-- Name: story_reference_assets story_reference_assets_id_project_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_reference_assets
    ADD CONSTRAINT story_reference_assets_id_project_id_key UNIQUE (id, project_id);


--
-- Name: story_reference_assets story_reference_assets_id_publisher_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_reference_assets
    ADD CONSTRAINT story_reference_assets_id_publisher_id_key UNIQUE (id, publisher_id);


--
-- Name: story_reference_assets story_reference_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_reference_assets
    ADD CONSTRAINT story_reference_assets_pkey PRIMARY KEY (id);


--
-- Name: story_scenes story_scenes_episode_id_scene_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_scenes
    ADD CONSTRAINT story_scenes_episode_id_scene_number_key UNIQUE (episode_id, scene_number);


--
-- Name: story_scenes story_scenes_id_episode_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_scenes
    ADD CONSTRAINT story_scenes_id_episode_id_key UNIQUE (id, episode_id);


--
-- Name: story_scenes story_scenes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_scenes
    ADD CONSTRAINT story_scenes_pkey PRIMARY KEY (id);


--
-- Name: story_shot_references story_shot_references_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shot_references
    ADD CONSTRAINT story_shot_references_pkey PRIMARY KEY (shot_id, reference_asset_id);


--
-- Name: story_shot_references story_shot_references_shot_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shot_references
    ADD CONSTRAINT story_shot_references_shot_id_position_key UNIQUE (shot_id, "position") DEFERRABLE INITIALLY DEFERRED;


--
-- Name: story_shots story_shots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shots
    ADD CONSTRAINT story_shots_pkey PRIMARY KEY (id);


--
-- Name: story_shots story_shots_scene_id_shot_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shots
    ADD CONSTRAINT story_shots_scene_id_shot_number_key UNIQUE (scene_id, shot_number) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: system_template_layers system_template_layers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_template_layers
    ADD CONSTRAINT system_template_layers_pkey PRIMARY KEY (id);


--
-- Name: system_template_layers system_template_layers_template_id_layer_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_template_layers
    ADD CONSTRAINT system_template_layers_template_id_layer_key_key UNIQUE (template_id, layer_key);


--
-- Name: system_templates system_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_templates
    ADD CONSTRAINT system_templates_pkey PRIMARY KEY (id);


--
-- Name: system_templates system_templates_template_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_templates
    ADD CONSTRAINT system_templates_template_slug_key UNIQUE (template_slug);


--
-- Name: templates templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.templates
    ADD CONSTRAINT templates_pkey PRIMARY KEY (id);


--
-- Name: tts_voices tts_voices_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tts_voices
    ADD CONSTRAINT tts_voices_name_key UNIQUE (name);


--
-- Name: tts_voices tts_voices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tts_voices
    ADD CONSTRAINT tts_voices_pkey PRIMARY KEY (id);


--
-- Name: ugc_reels ugc_reels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ugc_reels
    ADD CONSTRAINT ugc_reels_pkey PRIMARY KEY (id);


--
-- Name: compliance_audit_log uq_audit_workspace_seq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_audit_log
    ADD CONSTRAINT uq_audit_workspace_seq UNIQUE (client_workspace_id, seq);


--
-- Name: user_preferences user_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_preferences user_preferences_publisher_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_publisher_id_key UNIQUE (publisher_id);


--
-- Name: user_templates user_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_templates
    ADD CONSTRAINT user_templates_pkey PRIMARY KEY (id);


--
-- Name: user_templates user_templates_publisher_id_figma_template_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_templates
    ADD CONSTRAINT user_templates_publisher_id_figma_template_id_key UNIQUE (publisher_id, figma_template_id);


--
-- Name: vid_skill_brand_pack_audit vid_skill_brand_pack_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vid_skill_brand_pack_audit
    ADD CONSTRAINT vid_skill_brand_pack_audit_pkey PRIMARY KEY (id);


--
-- Name: video_ae_snapshots video_ae_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_ae_snapshots
    ADD CONSTRAINT video_ae_snapshots_pkey PRIMARY KEY (id);


--
-- Name: video_checkpoint_decisions video_checkpoint_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_checkpoint_decisions
    ADD CONSTRAINT video_checkpoint_decisions_pkey PRIMARY KEY (id);


--
-- Name: video_engagement video_engagement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_engagement
    ADD CONSTRAINT video_engagement_pkey PRIMARY KEY (id);


--
-- Name: video_engagement video_engagement_video_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_engagement
    ADD CONSTRAINT video_engagement_video_path_key UNIQUE (video_path);


--
-- Name: video_overlay_templates video_overlay_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_overlay_templates
    ADD CONSTRAINT video_overlay_templates_pkey PRIMARY KEY (id);


--
-- Name: video_post_pipeline_edits video_post_pipeline_edits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_post_pipeline_edits
    ADD CONSTRAINT video_post_pipeline_edits_pkey PRIMARY KEY (id);


--
-- Name: video_session_feedback video_session_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_session_feedback
    ADD CONSTRAINT video_session_feedback_pkey PRIMARY KEY (id);


--
-- Name: video_templates video_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_templates
    ADD CONSTRAINT video_templates_pkey PRIMARY KEY (id);


--
-- Name: video_templates video_templates_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_templates
    ADD CONSTRAINT video_templates_slug_key UNIQUE (slug);


--
-- Name: video_types video_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_types
    ADD CONSTRAINT video_types_pkey PRIMARY KEY (id);


--
-- Name: video_types video_types_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_types
    ADD CONSTRAINT video_types_slug_key UNIQUE (slug);


--
-- Name: video_voices video_voices_elevenlabs_voice_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_voices
    ADD CONSTRAINT video_voices_elevenlabs_voice_id_key UNIQUE (elevenlabs_voice_id);


--
-- Name: video_voices video_voices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_voices
    ADD CONSTRAINT video_voices_pkey PRIMARY KEY (id);


--
-- Name: video_voices video_voices_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_voices
    ADD CONSTRAINT video_voices_slug_key UNIQUE (slug);


--
-- Name: videos videos_video_urls_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_video_urls_key UNIQUE (video_url);


--
-- Name: voice_samples voice_samples_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voice_samples
    ADD CONSTRAINT voice_samples_pkey PRIMARY KEY (id);


--
-- Name: voice_samples voice_samples_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voice_samples
    ADD CONSTRAINT voice_samples_slug_key UNIQUE (slug);


--
-- Name: voice_samples voice_samples_voice_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voice_samples
    ADD CONSTRAINT voice_samples_voice_id_key UNIQUE (voice_id);


--
-- Name: workspace_content_stats workspace_content_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_content_stats
    ADD CONSTRAINT workspace_content_stats_pkey PRIMARY KEY (workspace_id);


--
-- Name: workspace_cost_ledger workspace_cost_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_cost_ledger
    ADD CONSTRAINT workspace_cost_ledger_pkey PRIMARY KEY (id);


--
-- Name: agency_leads_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agency_leads_created_at_idx ON public.agency_leads USING btree (created_at DESC);


--
-- Name: api_keys_key_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX api_keys_key_hash_idx ON public.api_keys USING btree (key_hash) WHERE (revoked_at IS NULL);


--
-- Name: api_keys_publisher_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX api_keys_publisher_id_idx ON public.api_keys USING btree (publisher_id);


--
-- Name: idx_ae_snapshots_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ae_snapshots_created_at ON public.video_ae_snapshots USING btree (created_at DESC);


--
-- Name: idx_ae_snapshots_video_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ae_snapshots_video_slug ON public.video_ae_snapshots USING btree (video_slug);


--
-- Name: idx_agent_conversations_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_conversations_workspace ON public.agent_conversations USING btree (workspace_id, created_at DESC);


--
-- Name: idx_agent_messages_conv; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_messages_conv ON public.agent_messages USING btree (conversation_id, created_at);


--
-- Name: idx_agent_messages_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_messages_workspace ON public.agent_messages USING btree (workspace_id, created_at DESC);


--
-- Name: idx_agent_tasks_drain; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_drain ON public.agent_tasks USING btree (status, created_at) WHERE (status = 'pending'::text);


--
-- Name: idx_agent_tasks_workspace_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_workspace_recent ON public.agent_tasks USING btree (workspace_id, created_at DESC);


--
-- Name: idx_agent_tasks_workspace_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_workspace_status ON public.agent_tasks USING btree (workspace_id, status) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text, 'executing'::text]));


--
-- Name: idx_ai_avatar_gens_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_avatar_gens_active ON public.ai_avatar_generations USING btree (status) WHERE (status = ANY (ARRAY['processing'::text, 'downloading'::text]));


--
-- Name: idx_ai_avatar_gens_history; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_avatar_gens_history ON public.ai_avatar_generations USING btree (publisher_id, status, created_at DESC);


--
-- Name: idx_ai_avatar_gens_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_avatar_gens_task ON public.ai_avatar_generations USING btree (external_task_id);


--
-- Name: idx_ai_image_gens_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_image_gens_batch ON public.ai_image_generations USING btree (batch_id) WHERE (batch_id IS NOT NULL);


--
-- Name: idx_ai_image_gens_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_image_gens_publisher ON public.ai_image_generations USING btree (publisher_id, created_at DESC);


--
-- Name: idx_ai_image_gens_rate_limit; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_image_gens_rate_limit ON public.ai_image_generations USING btree (publisher_id, status, created_at DESC);


--
-- Name: idx_ai_video_generations_parent_video_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_video_generations_parent_video_id ON public.ai_video_generations USING btree (parent_video_id) WHERE (parent_video_id IS NOT NULL);


--
-- Name: idx_ai_video_generations_story_shot_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_video_generations_story_shot_id ON public.ai_video_generations USING btree (story_shot_id) WHERE (story_shot_id IS NOT NULL);


--
-- Name: idx_ai_video_gens_publisher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_video_gens_publisher_id ON public.ai_video_generations USING btree (publisher_id);


--
-- Name: idx_ai_video_gens_rate_limit; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_video_gens_rate_limit ON public.ai_video_generations USING btree (publisher_id, status, created_at DESC);


--
-- Name: idx_ai_video_reupload_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_video_reupload_pending ON public.ai_video_generations USING btree (completed_at) WHERE (reupload_status = 'pending'::text);


--
-- Name: idx_ai_video_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_video_workspace ON public.ai_video_generations USING btree (client_workspace_id);


--
-- Name: idx_ai_videos_account_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_videos_account_active ON public.ai_video_generations USING btree (account_index, status) WHERE (status = 'processing'::text);


--
-- Name: idx_artifacts_active_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_artifacts_active_version ON public.artifacts USING btree (run_id, artifact_type) WHERE (is_active = true);


--
-- Name: idx_artifacts_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_artifacts_run ON public.artifacts USING btree (run_id);


--
-- Name: idx_artifacts_run_type_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_artifacts_run_type_version ON public.artifacts USING btree (run_id, artifact_type, version_number);


--
-- Name: idx_audit_log_workspace_id_changed_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_log_workspace_id_changed_at ON public.client_workspace_audit_log USING btree (client_workspace_id, changed_at DESC);


--
-- Name: idx_automations_next_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_automations_next_run ON public.automations USING btree (next_run_at) WHERE (status = 'active'::text);


--
-- Name: idx_automations_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_automations_publisher ON public.automations USING btree (publisher_id);


--
-- Name: idx_automations_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_automations_workspace ON public.automations USING btree (client_workspace_id);


--
-- Name: idx_brand_documents_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brand_documents_status ON public.brand_documents USING btree (status);


--
-- Name: idx_brand_documents_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brand_documents_user_id ON public.brand_documents USING btree (user_id);


--
-- Name: idx_brand_kits_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brand_kits_publisher ON public.brand_kits USING btree (publisher_id);


--
-- Name: idx_brand_kits_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brand_kits_workspace ON public.brand_kits USING btree (client_workspace_id);


--
-- Name: idx_brand_memory_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brand_memory_category ON public.brand_memory USING btree (category);


--
-- Name: idx_brand_memory_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brand_memory_user_id ON public.brand_memory USING btree (user_id);


--
-- Name: idx_client_interviews_workspace_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_client_interviews_workspace_active ON public.client_interviews USING btree (client_workspace_id, created_at DESC) WHERE (archived_at IS NULL);


--
-- Name: idx_client_interviews_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_client_interviews_workspace_id ON public.client_interviews USING btree (client_workspace_id) WHERE (archived_at IS NULL);


--
-- Name: idx_cloned_voices_publisher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cloned_voices_publisher_id ON public.cloned_voices USING btree (publisher_id);


--
-- Name: idx_compliance_approvals_piece; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_approvals_piece ON public.compliance_approvals USING btree (compliance_piece_id, created_at DESC);


--
-- Name: idx_compliance_audit_piece; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_audit_piece ON public.compliance_audit_log USING btree (compliance_piece_id, created_at DESC);


--
-- Name: idx_compliance_audit_workspace_seq; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_audit_workspace_seq ON public.compliance_audit_log USING btree (client_workspace_id, seq);


--
-- Name: idx_compliance_pieces_workspace_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_pieces_workspace_status ON public.compliance_pieces USING btree (client_workspace_id, status);


--
-- Name: idx_compliance_rules_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_rules_lookup ON public.compliance_rules USING btree (ruleset_id, jurisdiction, format, category);


--
-- Name: idx_content_outputs_approval; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_outputs_approval ON public.content_outputs USING btree (client_workspace_id, review_status, created_at DESC) WHERE (is_current = true);


--
-- Name: idx_content_outputs_current; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_outputs_current ON public.content_outputs USING btree (run_id, is_current) WHERE (is_current = true);


--
-- Name: idx_content_outputs_feed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_outputs_feed ON public.content_outputs USING btree (client_workspace_id, review_status, created_at DESC, id DESC) WHERE (is_current = true);


--
-- Name: idx_content_outputs_run_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_outputs_run_id ON public.content_outputs USING btree (run_id);


--
-- Name: idx_cop_content_output_platform; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cop_content_output_platform ON public.content_output_posts USING btree (content_output_id, platform);


--
-- Name: idx_cop_publisher_platform_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cop_publisher_platform_status ON public.content_output_posts USING btree (publisher_id, platform, status);


--
-- Name: idx_credit_transactions_dedupe; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credit_transactions_dedupe ON public.credit_transactions USING btree (dedupe_id) WHERE (dedupe_id IS NOT NULL);


--
-- Name: idx_credit_transactions_history; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credit_transactions_history ON public.credit_transactions USING btree (publisher_id, created_at DESC);


--
-- Name: idx_credit_transactions_related_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credit_transactions_related_run ON public.credit_transactions USING btree (related_run_id) WHERE (related_run_id IS NOT NULL);


--
-- Name: idx_credit_transactions_stripe_payment_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_credit_transactions_stripe_payment_id ON public.credit_transactions USING btree (stripe_payment_id) WHERE (stripe_payment_id IS NOT NULL);


--
-- Name: idx_cw_created_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cw_created_by ON public.client_workspaces USING btree (created_by);


--
-- Name: idx_cw_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cw_slug ON public.client_workspaces USING btree (slug);


--
-- Name: idx_document_chunks_document_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_document_chunks_document_id ON public.document_chunks USING btree (document_id);


--
-- Name: idx_document_chunks_embedding; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_document_chunks_embedding ON public.document_chunks USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: idx_document_chunks_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_document_chunks_user_id ON public.document_chunks USING btree (user_id);


--
-- Name: idx_editorial_guideline_versions_current; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_editorial_guideline_versions_current ON public.editorial_guideline_versions USING btree (editorial_guideline_id) WHERE (is_current = true);


--
-- Name: INDEX idx_editorial_guideline_versions_current; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON INDEX public.idx_editorial_guideline_versions_current IS 'UNIQUE partial index — at most one row per editorial_guideline_id may have is_current=true. DB-level guarantee against concurrent-insert races in addition to the application-side flip-prior-then-insert sequence.';


--
-- Name: idx_editorial_guideline_versions_parent_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_editorial_guideline_versions_parent_active ON public.editorial_guideline_versions USING btree (editorial_guideline_id) WHERE (archived_at IS NULL);


--
-- Name: idx_editorial_guidelines_workspace_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_editorial_guidelines_workspace_active ON public.editorial_guidelines USING btree (client_workspace_id) WHERE (archived_at IS NULL);


--
-- Name: idx_feed_articles_cluster_status_jurisdiction; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feed_articles_cluster_status_jurisdiction ON public.feed_articles USING btree (cluster_status, jurisdiction);


--
-- Name: idx_feed_articles_embed_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feed_articles_embed_status ON public.feed_articles USING btree (embed_status);


--
-- Name: idx_feed_articles_embedding; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feed_articles_embedding ON public.feed_articles USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: idx_feed_cluster_centroids_centroid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feed_cluster_centroids_centroid ON public.feed_cluster_centroids USING hnsw (centroid public.vector_cosine_ops);


--
-- Name: idx_feed_cluster_centroids_jurisdiction_window; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feed_cluster_centroids_jurisdiction_window ON public.feed_cluster_centroids USING btree (jurisdiction, window_start);


--
-- Name: idx_feed_idea_cards_workspace_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feed_idea_cards_workspace_date ON public.feed_idea_cards USING btree (client_workspace_id, for_date);


--
-- Name: idx_figma_template_layers_template; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_figma_template_layers_template ON public.figma_template_layers USING btree (template_id);


--
-- Name: idx_figma_templates_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_figma_templates_publisher ON public.figma_templates USING btree (publisher_id);


--
-- Name: idx_lens_versions_current; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lens_versions_current ON public.lens_versions USING btree (lens_id) WHERE (is_current = true);


--
-- Name: idx_lens_versions_current_definitive; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lens_versions_current_definitive ON public.lens_versions USING btree (lens_id, lens_type) WHERE ((is_current = true) AND (is_definitive = true));


--
-- Name: idx_lens_versions_lens; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lens_versions_lens ON public.lens_versions USING btree (lens_id);


--
-- Name: idx_lenses_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lenses_publisher ON public.lenses USING btree (publisher_id);


--
-- Name: idx_lenses_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lenses_workspace ON public.lenses USING btree (client_workspace_id);


--
-- Name: idx_lenses_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lenses_workspace_id ON public.lenses USING btree (client_workspace_id) WHERE (client_workspace_id IS NOT NULL);


--
-- Name: idx_lenses_workspace_type_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_lenses_workspace_type_unique ON public.lenses USING btree (client_workspace_id, lens_type) WHERE ((client_workspace_id IS NOT NULL) AND (lens_type IS NOT NULL));


--
-- Name: idx_news_search_tsv; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_news_search_tsv ON public.news USING gin (search_tsv);


--
-- Name: idx_news_topic_tags; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_news_topic_tags ON public.news USING gin (topic_tags);


--
-- Name: idx_notifications_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_created ON public.notifications USING btree (created_at DESC);


--
-- Name: idx_notifications_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_publisher ON public.notifications USING btree (publisher_id);


--
-- Name: idx_notifications_publisher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_publisher_id ON public.notifications USING btree (publisher_id, created_at DESC);


--
-- Name: idx_notifications_unread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_unread ON public.notifications USING btree (publisher_id, is_read) WHERE (is_read = false);


--
-- Name: idx_podcast_episode_articles_episode; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_podcast_episode_articles_episode ON public.podcast_episode_articles USING btree (episode_id);


--
-- Name: idx_podcast_episodes_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_podcast_episodes_publisher ON public.podcast_episodes USING btree (publisher_id);


--
-- Name: idx_podcast_episodes_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_podcast_episodes_status ON public.podcast_episodes USING btree (status);


--
-- Name: idx_rag_query_logs_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_rag_query_logs_user_id ON public.rag_query_logs USING btree (user_id);


--
-- Name: idx_runs_automation_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_runs_automation_id ON public.runs USING btree (automation_id) WHERE (automation_id IS NOT NULL);


--
-- Name: idx_runs_news_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_runs_news_id ON public.runs USING btree (news_id);


--
-- Name: idx_runs_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_runs_publisher ON public.runs USING btree (publisher_id);


--
-- Name: idx_runs_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_runs_status ON public.runs USING btree (status);


--
-- Name: idx_runs_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_runs_workspace ON public.runs USING btree (client_workspace_id);


--
-- Name: idx_saved_articles_article_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_saved_articles_article_id ON public.saved_articles USING btree (article_id);


--
-- Name: idx_saved_articles_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_saved_articles_user_id ON public.saved_articles USING btree (user_id);


--
-- Name: idx_story_episodes_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_story_episodes_project ON public.story_episodes USING btree (project_id);


--
-- Name: idx_story_projects_publisher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_story_projects_publisher ON public.story_projects USING btree (publisher_id, updated_at DESC);


--
-- Name: idx_story_ref_assets_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_story_ref_assets_project ON public.story_reference_assets USING btree (project_id);


--
-- Name: idx_story_scenes_episode; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_story_scenes_episode ON public.story_scenes USING btree (episode_id);


--
-- Name: idx_story_shot_refs_asset; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_story_shot_refs_asset ON public.story_shot_references USING btree (reference_asset_id);


--
-- Name: idx_story_shots_episode_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_story_shots_episode_status ON public.story_shots USING btree (episode_id, video_status);


--
-- Name: idx_story_shots_scene; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_story_shots_scene ON public.story_shots USING btree (scene_id);


--
-- Name: idx_story_shots_video_gen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_story_shots_video_gen ON public.story_shots USING btree (video_generation_id);


--
-- Name: idx_system_template_layers_template; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_template_layers_template ON public.system_template_layers USING btree (template_id);


--
-- Name: idx_templates_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_templates_category ON public.templates USING btree (category);


--
-- Name: idx_ugc_reels_history; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ugc_reels_history ON public.ugc_reels USING btree (publisher_id, status, created_at DESC);


--
-- Name: idx_video_engagement_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_engagement_status ON public.video_engagement USING btree (status);


--
-- Name: idx_video_gens_user_provider_model_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_gens_user_provider_model_created ON public.ai_video_generations USING btree (publisher_id, provider, model, created_at DESC);


--
-- Name: idx_video_overlay_templates_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_overlay_templates_category ON public.video_overlay_templates USING btree (category);


--
-- Name: idx_video_overlay_templates_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_overlay_templates_status ON public.video_overlay_templates USING btree (status);


--
-- Name: idx_video_overlay_templates_tags; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_overlay_templates_tags ON public.video_overlay_templates USING gin (tags);


--
-- Name: idx_video_voices_active_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_voices_active_lookup ON public.video_voices USING btree (status, is_default DESC, name) WHERE (status = 'active'::text);


--
-- Name: idx_video_voices_created_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_voices_created_by ON public.video_voices USING btree (created_by);


--
-- Name: idx_voice_samples_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_voice_samples_slug ON public.voice_samples USING btree (slug);


--
-- Name: idx_voice_samples_voice_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_voice_samples_voice_id ON public.voice_samples USING btree (voice_id);


--
-- Name: social_connections_client_workspace_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX social_connections_client_workspace_idx ON public.social_connections USING btree (client_workspace_id) WHERE (client_workspace_id IS NOT NULL);


--
-- Name: uq_active_workspace_approver; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_active_workspace_approver ON public.compliance_workspace_approvers USING btree (client_workspace_id, approver_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_compliance_piece_content_output; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_compliance_piece_content_output ON public.compliance_pieces USING btree (content_output_id) WHERE (content_output_id IS NOT NULL);


--
-- Name: uq_current_ruleset_scope_jurisdiction; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_current_ruleset_scope_jurisdiction ON public.compliance_rulesets USING btree (COALESCE(client_workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), jurisdiction) WHERE is_current;


--
-- Name: uq_feed_idea_cards_workspace_cluster_date; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_feed_idea_cards_workspace_cluster_date ON public.feed_idea_cards USING btree (client_workspace_id, cluster_id, for_date);


--
-- Name: uq_live_approval_per_piece; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_live_approval_per_piece ON public.compliance_approvals USING btree (compliance_piece_id) WHERE (superseded_at IS NULL);


--
-- Name: vid_skill_brand_pack_audit_action_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vid_skill_brand_pack_audit_action_ts ON public.vid_skill_brand_pack_audit USING btree (action, ts DESC);


--
-- Name: vid_skill_brand_pack_audit_brand_id_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vid_skill_brand_pack_audit_brand_id_ts ON public.vid_skill_brand_pack_audit USING btree (brand_id, ts DESC);


--
-- Name: vid_skill_brand_pack_audit_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vid_skill_brand_pack_audit_ts ON public.vid_skill_brand_pack_audit USING btree (ts DESC);


--
-- Name: video_voices_single_default; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX video_voices_single_default ON public.video_voices USING btree (is_default) WHERE (is_default = true);


--
-- Name: workspace_cost_ledger_provider_external_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX workspace_cost_ledger_provider_external_uidx ON public.workspace_cost_ledger USING btree (provider, external_id) WHERE (external_id IS NOT NULL);


--
-- Name: workspace_cost_ledger_task_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_cost_ledger_task_idx ON public.workspace_cost_ledger USING btree (task_id) WHERE (task_id IS NOT NULL);


--
-- Name: workspace_cost_ledger_workspace_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_cost_ledger_workspace_time_idx ON public.workspace_cost_ledger USING btree (client_workspace_id, created_at DESC);


--
-- Name: agent_messages agent_message_broadcast; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_message_broadcast AFTER INSERT ON public.agent_messages FOR EACH ROW EXECUTE FUNCTION public.broadcast_agent_message();


--
-- Name: ai_avatar_generations ai_avatar_consent_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ai_avatar_consent_immutable BEFORE UPDATE ON public.ai_avatar_generations FOR EACH ROW EXECUTE FUNCTION public.prevent_avatar_consent_change();


--
-- Name: ai_avatar_generations ai_avatar_generations_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ai_avatar_generations_updated_at BEFORE UPDATE ON public.ai_avatar_generations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: ai_image_generations ai_image_generations_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ai_image_generations_updated_at BEFORE UPDATE ON public.ai_image_generations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: ai_video_generations ai_video_generations_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ai_video_generations_updated_at BEFORE UPDATE ON public.ai_video_generations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: content_outputs content_outputs_stats_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER content_outputs_stats_trigger AFTER INSERT OR DELETE OR UPDATE OF review_status ON public.content_outputs FOR EACH ROW EXECUTE FUNCTION public.update_workspace_content_stats();


--
-- Name: figma_templates figma_templates_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER figma_templates_updated_at BEFORE UPDATE ON public.figma_templates FOR EACH ROW EXECUTE FUNCTION public.update_figma_templates_updated_at();


--
-- Name: presenters presenters_prevent_slug_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER presenters_prevent_slug_change BEFORE UPDATE ON public.presenters FOR EACH ROW EXECUTE FUNCTION public.prevent_slug_change();


--
-- Name: presenters presenters_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER presenters_updated_at BEFORE UPDATE ON public.presenters FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: agent_tasks set_agent_tasks_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_agent_tasks_updated_at BEFORE UPDATE ON public.agent_tasks FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: client_workspaces set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.client_workspaces FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: story_episodes story_episodes_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER story_episodes_updated_at BEFORE UPDATE ON public.story_episodes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: story_projects story_projects_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER story_projects_updated_at BEFORE UPDATE ON public.story_projects FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: story_reference_assets story_reference_assets_protect; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER story_reference_assets_protect BEFORE UPDATE ON public.story_reference_assets FOR EACH ROW EXECUTE FUNCTION public.story_studio_block_client_writes();


--
-- Name: story_reference_assets story_reference_assets_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER story_reference_assets_updated_at BEFORE UPDATE ON public.story_reference_assets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: story_scenes story_scenes_protect; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER story_scenes_protect BEFORE UPDATE ON public.story_scenes FOR EACH ROW EXECUTE FUNCTION public.story_studio_block_client_writes();


--
-- Name: story_scenes story_scenes_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER story_scenes_updated_at BEFORE UPDATE ON public.story_scenes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: story_shots story_shots_protect; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER story_shots_protect BEFORE UPDATE ON public.story_shots FOR EACH ROW EXECUTE FUNCTION public.story_studio_block_client_writes();


--
-- Name: story_shots story_shots_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER story_shots_updated_at BEFORE UPDATE ON public.story_shots FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: compliance_audit_log trg_block_compliance_audit_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_block_compliance_audit_delete BEFORE DELETE ON public.compliance_audit_log FOR EACH ROW EXECUTE FUNCTION public.block_compliance_audit_mutation();


--
-- Name: compliance_audit_log trg_block_compliance_audit_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_block_compliance_audit_update BEFORE UPDATE ON public.compliance_audit_log FOR EACH ROW EXECUTE FUNCTION public.block_compliance_audit_mutation();


--
-- Name: compliance_workspace_config trg_enforce_jurisdiction_set_no_exempt; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_enforce_jurisdiction_set_no_exempt BEFORE INSERT OR UPDATE ON public.compliance_workspace_config FOR EACH ROW EXECUTE FUNCTION public.enforce_jurisdiction_set_no_exempt_pieces();


--
-- Name: compliance_pieces trg_enforce_regulated_piece_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_enforce_regulated_piece_status BEFORE INSERT OR UPDATE ON public.compliance_pieces FOR EACH ROW EXECUTE FUNCTION public.enforce_regulated_piece_status();


--
-- Name: client_workspaces trg_increment_client_workspace_version; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_increment_client_workspace_version BEFORE UPDATE ON public.client_workspaces FOR EACH ROW EXECUTE FUNCTION public.increment_client_workspace_version();


--
-- Name: compliance_workspace_approvers trg_prevent_self_grant_approver; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_prevent_self_grant_approver BEFORE INSERT OR UPDATE ON public.compliance_workspace_approvers FOR EACH ROW EXECUTE FUNCTION public.prevent_self_grant_approver();


--
-- Name: publishers trg_protect_full_platform_access; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_full_platform_access BEFORE UPDATE ON public.publishers FOR EACH ROW EXECUTE FUNCTION public.prevent_self_update_full_platform_access();


--
-- Name: publishers trg_protect_is_staff; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_is_staff BEFORE UPDATE ON public.publishers FOR EACH ROW EXECUTE FUNCTION public.prevent_self_update_is_staff();


--
-- Name: client_interviews trg_set_client_interview_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_set_client_interview_updated_at BEFORE UPDATE ON public.client_interviews FOR EACH ROW EXECUTE FUNCTION public.set_client_interview_updated_at();


--
-- Name: content_output_posts trg_set_content_output_posts_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_set_content_output_posts_updated_at BEFORE UPDATE ON public.content_output_posts FOR EACH ROW EXECUTE FUNCTION public.set_content_output_posts_updated_at();


--
-- Name: editorial_guideline_versions trg_set_editorial_guideline_version_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_set_editorial_guideline_version_updated_at BEFORE UPDATE ON public.editorial_guideline_versions FOR EACH ROW EXECUTE FUNCTION public.set_editorial_guideline_version_updated_at();


--
-- Name: ugc_reels ugc_reels_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ugc_reels_updated_at BEFORE UPDATE ON public.ugc_reels FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: brand_documents update_brand_documents_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_brand_documents_updated_at BEFORE UPDATE ON public.brand_documents FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: brand_memory update_brand_memory_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_brand_memory_updated_at BEFORE UPDATE ON public.brand_memory FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: video_engagement video_engagement_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER video_engagement_updated_at BEFORE UPDATE ON public.video_engagement FOR EACH ROW EXECUTE FUNCTION public.video_engagement_set_updated_at();


--
-- Name: video_overlay_templates video_overlay_templates_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER video_overlay_templates_updated_at BEFORE UPDATE ON public.video_overlay_templates FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: video_voices video_voices_prevent_slug_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER video_voices_prevent_slug_change BEFORE UPDATE ON public.video_voices FOR EACH ROW EXECUTE FUNCTION public.prevent_slug_change();


--
-- Name: video_voices video_voices_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER video_voices_updated_at BEFORE UPDATE ON public.video_voices FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: agent_conversations agent_conversations_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_conversations
    ADD CONSTRAINT agent_conversations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: agent_messages agent_messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_messages
    ADD CONSTRAINT agent_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.agent_conversations(id) ON DELETE CASCADE;


--
-- Name: agent_messages agent_messages_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_messages
    ADD CONSTRAINT agent_messages_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: agent_tasks agent_tasks_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.agent_conversations(id);


--
-- Name: agent_tasks agent_tasks_triggered_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_triggered_by_fkey FOREIGN KEY (triggered_by) REFERENCES auth.users(id);


--
-- Name: agent_tasks agent_tasks_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: ai_avatar_generations ai_avatar_generations_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_avatar_generations
    ADD CONSTRAINT ai_avatar_generations_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: ai_image_generations ai_image_generations_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_image_generations
    ADD CONSTRAINT ai_image_generations_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: ai_video_generations ai_video_generations_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_video_generations
    ADD CONSTRAINT ai_video_generations_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: ai_video_generations ai_video_generations_parent_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_video_generations
    ADD CONSTRAINT ai_video_generations_parent_video_id_fkey FOREIGN KEY (parent_video_id) REFERENCES public.ai_video_generations(id) ON DELETE SET NULL;


--
-- Name: ai_video_generations ai_video_generations_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_video_generations
    ADD CONSTRAINT ai_video_generations_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: api_keys api_keys_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE CASCADE;


--
-- Name: artifacts artifacts_prompt_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT artifacts_prompt_version_id_fkey FOREIGN KEY (prompt_version_id) REFERENCES public.prompt_versions(id);


--
-- Name: artifacts artifacts_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT artifacts_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.runs(id) ON DELETE CASCADE;


--
-- Name: automations automations_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: automations automations_format_spec_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_format_spec_id_fkey FOREIGN KEY (format_spec_id) REFERENCES public.format_specs(id);


--
-- Name: automations automations_lens_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_lens_id_fkey FOREIGN KEY (lens_id) REFERENCES public.lenses(id) ON DELETE SET NULL;


--
-- Name: automations automations_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: automations automations_video_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_video_type_id_fkey FOREIGN KEY (video_type_id) REFERENCES public.video_types(id);


--
-- Name: brand_documents brand_documents_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_documents
    ADD CONSTRAINT brand_documents_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: brand_documents brand_documents_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_documents
    ADD CONSTRAINT brand_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: brand_kits brand_kits_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_kits
    ADD CONSTRAINT brand_kits_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: brand_kits brand_kits_cloned_voice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_kits
    ADD CONSTRAINT brand_kits_cloned_voice_id_fkey FOREIGN KEY (cloned_voice_id) REFERENCES public.cloned_voices(id) ON DELETE SET NULL;


--
-- Name: brand_kits brand_kits_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_kits
    ADD CONSTRAINT brand_kits_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: brand_memory brand_memory_source_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_memory
    ADD CONSTRAINT brand_memory_source_document_id_fkey FOREIGN KEY (source_document_id) REFERENCES public.brand_documents(id) ON DELETE SET NULL;


--
-- Name: brand_memory brand_memory_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_memory
    ADD CONSTRAINT brand_memory_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: client_interviews client_interviews_am_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_interviews
    ADD CONSTRAINT client_interviews_am_user_id_fkey FOREIGN KEY (am_user_id) REFERENCES public.publishers(id) ON DELETE SET NULL;


--
-- Name: client_interviews client_interviews_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_interviews
    ADD CONSTRAINT client_interviews_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE CASCADE;


--
-- Name: client_workspace_audit_log client_workspace_audit_log_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspace_audit_log
    ADD CONSTRAINT client_workspace_audit_log_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.publishers(id) ON DELETE RESTRICT;


--
-- Name: client_workspace_audit_log client_workspace_audit_log_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspace_audit_log
    ADD CONSTRAINT client_workspace_audit_log_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE CASCADE;


--
-- Name: client_workspaces client_workspaces_am_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspaces
    ADD CONSTRAINT client_workspaces_am_user_id_fkey FOREIGN KEY (am_user_id) REFERENCES public.publishers(id) ON DELETE SET NULL;


--
-- Name: client_workspaces client_workspaces_brand_kit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspaces
    ADD CONSTRAINT client_workspaces_brand_kit_id_fkey FOREIGN KEY (brand_kit_id) REFERENCES public.brand_kits(id);


--
-- Name: client_workspaces client_workspaces_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspaces
    ADD CONSTRAINT client_workspaces_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);


--
-- Name: client_workspaces client_workspaces_lens_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspaces
    ADD CONSTRAINT client_workspaces_lens_id_fkey FOREIGN KEY (lens_id) REFERENCES public.lenses(id);


--
-- Name: client_workspaces client_workspaces_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_workspaces
    ADD CONSTRAINT client_workspaces_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.publishers(id) ON DELETE SET NULL;


--
-- Name: cloned_voices cloned_voices_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cloned_voices
    ADD CONSTRAINT cloned_voices_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: compliance_approvals compliance_approvals_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_approvals
    ADD CONSTRAINT compliance_approvals_approver_id_fkey FOREIGN KEY (approver_id) REFERENCES public.publishers(id) ON DELETE RESTRICT;


--
-- Name: compliance_approvals compliance_approvals_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_approvals
    ADD CONSTRAINT compliance_approvals_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE RESTRICT;


--
-- Name: compliance_approvals compliance_approvals_compliance_piece_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_approvals
    ADD CONSTRAINT compliance_approvals_compliance_piece_id_fkey FOREIGN KEY (compliance_piece_id) REFERENCES public.compliance_pieces(id) ON DELETE RESTRICT;


--
-- Name: compliance_approvals compliance_approvals_ruleset_snapshot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_approvals
    ADD CONSTRAINT compliance_approvals_ruleset_snapshot_id_fkey FOREIGN KEY (ruleset_snapshot_id) REFERENCES public.compliance_ruleset_snapshots(id) ON DELETE RESTRICT;


--
-- Name: compliance_audit_chain_head compliance_audit_chain_head_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_audit_chain_head
    ADD CONSTRAINT compliance_audit_chain_head_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE RESTRICT;


--
-- Name: compliance_audit_log compliance_audit_log_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_audit_log
    ADD CONSTRAINT compliance_audit_log_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.publishers(id) ON DELETE RESTRICT;


--
-- Name: compliance_audit_log compliance_audit_log_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_audit_log
    ADD CONSTRAINT compliance_audit_log_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE RESTRICT;


--
-- Name: compliance_audit_log compliance_audit_log_compliance_piece_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_audit_log
    ADD CONSTRAINT compliance_audit_log_compliance_piece_id_fkey FOREIGN KEY (compliance_piece_id) REFERENCES public.compliance_pieces(id) ON DELETE RESTRICT;


--
-- Name: compliance_audit_log compliance_audit_log_ruleset_snapshot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_audit_log
    ADD CONSTRAINT compliance_audit_log_ruleset_snapshot_id_fkey FOREIGN KEY (ruleset_snapshot_id) REFERENCES public.compliance_ruleset_snapshots(id) ON DELETE RESTRICT;


--
-- Name: compliance_pieces compliance_pieces_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_pieces
    ADD CONSTRAINT compliance_pieces_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE RESTRICT;


--
-- Name: compliance_pieces compliance_pieces_content_output_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_pieces
    ADD CONSTRAINT compliance_pieces_content_output_id_fkey FOREIGN KEY (content_output_id) REFERENCES public.content_outputs(id) ON DELETE RESTRICT;


--
-- Name: compliance_pieces compliance_pieces_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_pieces
    ADD CONSTRAINT compliance_pieces_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.publishers(id) ON DELETE RESTRICT;


--
-- Name: compliance_pieces compliance_pieces_last_editor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_pieces
    ADD CONSTRAINT compliance_pieces_last_editor_id_fkey FOREIGN KEY (last_editor_id) REFERENCES public.publishers(id) ON DELETE RESTRICT;


--
-- Name: compliance_pieces compliance_pieces_ruleset_snapshot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_pieces
    ADD CONSTRAINT compliance_pieces_ruleset_snapshot_id_fkey FOREIGN KEY (ruleset_snapshot_id) REFERENCES public.compliance_ruleset_snapshots(id) ON DELETE RESTRICT;


--
-- Name: compliance_rules compliance_rules_ruleset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_rules
    ADD CONSTRAINT compliance_rules_ruleset_id_fkey FOREIGN KEY (ruleset_id) REFERENCES public.compliance_rulesets(id) ON DELETE CASCADE;


--
-- Name: compliance_ruleset_snapshots compliance_ruleset_snapshots_baseline_ruleset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_ruleset_snapshots
    ADD CONSTRAINT compliance_ruleset_snapshots_baseline_ruleset_id_fkey FOREIGN KEY (baseline_ruleset_id) REFERENCES public.compliance_rulesets(id) ON DELETE SET NULL;


--
-- Name: compliance_ruleset_snapshots compliance_ruleset_snapshots_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_ruleset_snapshots
    ADD CONSTRAINT compliance_ruleset_snapshots_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE RESTRICT;


--
-- Name: compliance_ruleset_snapshots compliance_ruleset_snapshots_override_ruleset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_ruleset_snapshots
    ADD CONSTRAINT compliance_ruleset_snapshots_override_ruleset_id_fkey FOREIGN KEY (override_ruleset_id) REFERENCES public.compliance_rulesets(id) ON DELETE SET NULL;


--
-- Name: compliance_rulesets compliance_rulesets_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_rulesets
    ADD CONSTRAINT compliance_rulesets_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE CASCADE;


--
-- Name: compliance_rulesets compliance_rulesets_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_rulesets
    ADD CONSTRAINT compliance_rulesets_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.publishers(id) ON DELETE SET NULL;


--
-- Name: compliance_workspace_approvers compliance_workspace_approvers_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_workspace_approvers
    ADD CONSTRAINT compliance_workspace_approvers_approver_id_fkey FOREIGN KEY (approver_id) REFERENCES public.publishers(id) ON DELETE RESTRICT;


--
-- Name: compliance_workspace_approvers compliance_workspace_approvers_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_workspace_approvers
    ADD CONSTRAINT compliance_workspace_approvers_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE CASCADE;


--
-- Name: compliance_workspace_approvers compliance_workspace_approvers_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_workspace_approvers
    ADD CONSTRAINT compliance_workspace_approvers_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.publishers(id) ON DELETE SET NULL;


--
-- Name: compliance_workspace_config compliance_workspace_config_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_workspace_config
    ADD CONSTRAINT compliance_workspace_config_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE CASCADE;


--
-- Name: content_output_posts content_output_posts_content_output_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_output_posts
    ADD CONSTRAINT content_output_posts_content_output_id_fkey FOREIGN KEY (content_output_id) REFERENCES public.content_outputs(id) ON DELETE CASCADE;


--
-- Name: content_outputs content_outputs_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_outputs
    ADD CONSTRAINT content_outputs_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: content_outputs content_outputs_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_outputs
    ADD CONSTRAINT content_outputs_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);


--
-- Name: content_outputs content_outputs_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_outputs
    ADD CONSTRAINT content_outputs_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.runs(id) ON DELETE CASCADE;


--
-- Name: credit_transactions credit_transactions_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: credit_transactions credit_transactions_related_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_related_run_id_fkey FOREIGN KEY (related_run_id) REFERENCES public.runs(id) ON DELETE SET NULL;


--
-- Name: credit_transactions credit_transactions_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: credits credits_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credits
    ADD CONSTRAINT credits_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: document_chunks document_chunks_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_chunks
    ADD CONSTRAINT document_chunks_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.brand_documents(id) ON DELETE CASCADE;


--
-- Name: document_chunks document_chunks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_chunks
    ADD CONSTRAINT document_chunks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: editorial_guideline_versions editorial_guideline_versions_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_guideline_versions
    ADD CONSTRAINT editorial_guideline_versions_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.publishers(id) ON DELETE SET NULL;


--
-- Name: editorial_guideline_versions editorial_guideline_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_guideline_versions
    ADD CONSTRAINT editorial_guideline_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.publishers(id) ON DELETE SET NULL;


--
-- Name: editorial_guideline_versions editorial_guideline_versions_editorial_guideline_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_guideline_versions
    ADD CONSTRAINT editorial_guideline_versions_editorial_guideline_id_fkey FOREIGN KEY (editorial_guideline_id) REFERENCES public.editorial_guidelines(id) ON DELETE CASCADE;


--
-- Name: editorial_guidelines editorial_guidelines_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editorial_guidelines
    ADD CONSTRAINT editorial_guidelines_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE CASCADE;


--
-- Name: feed_articles feed_articles_cluster_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_articles
    ADD CONSTRAINT feed_articles_cluster_id_fkey FOREIGN KEY (cluster_id) REFERENCES public.feed_cluster_centroids(id) ON DELETE SET NULL;


--
-- Name: feed_idea_cards feed_idea_cards_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_idea_cards
    ADD CONSTRAINT feed_idea_cards_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE CASCADE;


--
-- Name: feed_idea_cards feed_idea_cards_cluster_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_idea_cards
    ADD CONSTRAINT feed_idea_cards_cluster_id_fkey FOREIGN KEY (cluster_id) REFERENCES public.feed_cluster_centroids(id) ON DELETE CASCADE;


--
-- Name: figma_template_layers figma_template_layers_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.figma_template_layers
    ADD CONSTRAINT figma_template_layers_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.figma_templates(id) ON DELETE CASCADE;


--
-- Name: figma_templates figma_templates_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.figma_templates
    ADD CONSTRAINT figma_templates_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: compliance_pieces fk_compliance_pieces_current_approval; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_pieces
    ADD CONSTRAINT fk_compliance_pieces_current_approval FOREIGN KEY (current_approval_id) REFERENCES public.compliance_approvals(id) ON DELETE SET NULL;


--
-- Name: lens_versions lens_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lens_versions
    ADD CONSTRAINT lens_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.publishers(id) ON DELETE SET NULL;


--
-- Name: lens_versions lens_versions_lens_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lens_versions
    ADD CONSTRAINT lens_versions_lens_id_fkey FOREIGN KEY (lens_id) REFERENCES public.lenses(id) ON DELETE RESTRICT;


--
-- Name: lenses lenses_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lenses
    ADD CONSTRAINT lenses_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: lenses lenses_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lenses
    ADD CONSTRAINT lenses_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_related_automation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_related_automation_id_fkey FOREIGN KEY (related_automation_id) REFERENCES public.automations(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_related_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_related_run_id_fkey FOREIGN KEY (related_run_id) REFERENCES public.runs(id) ON DELETE SET NULL;


--
-- Name: podcast_episode_articles podcast_episode_articles_episode_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.podcast_episode_articles
    ADD CONSTRAINT podcast_episode_articles_episode_id_fkey FOREIGN KEY (episode_id) REFERENCES public.podcast_episodes(id) ON DELETE CASCADE;


--
-- Name: podcast_episodes podcast_episodes_lens_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.podcast_episodes
    ADD CONSTRAINT podcast_episodes_lens_version_id_fkey FOREIGN KEY (lens_version_id) REFERENCES public.lens_versions(id) ON DELETE SET NULL;


--
-- Name: podcast_episodes podcast_episodes_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.podcast_episodes
    ADD CONSTRAINT podcast_episodes_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: presenter_backgrounds presenter_backgrounds_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenter_backgrounds
    ADD CONSTRAINT presenter_backgrounds_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE CASCADE;


--
-- Name: presenter_composites presenter_composites_background_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenter_composites
    ADD CONSTRAINT presenter_composites_background_id_fkey FOREIGN KEY (background_id) REFERENCES public.presenter_backgrounds(id) ON DELETE CASCADE;


--
-- Name: presenter_composites presenter_composites_presenter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenter_composites
    ADD CONSTRAINT presenter_composites_presenter_id_fkey FOREIGN KEY (presenter_id) REFERENCES public.presenters(id) ON DELETE CASCADE;


--
-- Name: presenters presenters_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.presenters
    ADD CONSTRAINT presenters_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE CASCADE;


--
-- Name: publishers publishers_default_lens_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publishers
    ADD CONSTRAINT publishers_default_lens_id_fkey FOREIGN KEY (default_lens_id) REFERENCES public.lenses(id) ON DELETE SET NULL;


--
-- Name: publishers publishers_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publishers
    ADD CONSTRAINT publishers_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: rag_query_logs rag_query_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rag_query_logs
    ADD CONSTRAINT rag_query_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: runs runs_automation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_automation_id_fkey FOREIGN KEY (automation_id) REFERENCES public.automations(id) ON DELETE SET NULL;


--
-- Name: runs runs_background_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_background_id_fkey FOREIGN KEY (background_id) REFERENCES public.presenter_backgrounds(id) ON DELETE SET NULL;


--
-- Name: runs runs_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: runs runs_format_spec_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_format_spec_id_fkey FOREIGN KEY (format_spec_id) REFERENCES public.format_specs(id) ON DELETE RESTRICT;


--
-- Name: runs runs_lens_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_lens_version_id_fkey FOREIGN KEY (lens_version_id) REFERENCES public.lens_versions(id) ON DELETE RESTRICT;


--
-- Name: runs runs_news_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_news_id_fkey FOREIGN KEY (news_id) REFERENCES public.news(news_id);


--
-- Name: runs runs_presenter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_presenter_id_fkey FOREIGN KEY (presenter_id) REFERENCES public.presenters(id) ON DELETE SET NULL;


--
-- Name: runs runs_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE CASCADE;


--
-- Name: runs runs_video_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_video_type_id_fkey FOREIGN KEY (video_type_id) REFERENCES public.video_types(id);


--
-- Name: saved_articles saved_articles_article_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_articles
    ADD CONSTRAINT saved_articles_article_id_fkey FOREIGN KEY (article_id) REFERENCES public.news(news_id) ON DELETE CASCADE;


--
-- Name: saved_articles saved_articles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_articles
    ADD CONSTRAINT saved_articles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: social_connections social_connections_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_connections
    ADD CONSTRAINT social_connections_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: social_connections social_connections_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_connections
    ADD CONSTRAINT social_connections_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: story_episodes story_episodes_project_id_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_episodes
    ADD CONSTRAINT story_episodes_project_id_publisher_id_fkey FOREIGN KEY (project_id, publisher_id) REFERENCES public.story_projects(id, publisher_id) ON DELETE CASCADE;


--
-- Name: story_episodes story_episodes_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_episodes
    ADD CONSTRAINT story_episodes_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: story_projects story_projects_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_projects
    ADD CONSTRAINT story_projects_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: story_reference_assets story_reference_assets_project_id_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_reference_assets
    ADD CONSTRAINT story_reference_assets_project_id_publisher_id_fkey FOREIGN KEY (project_id, publisher_id) REFERENCES public.story_projects(id, publisher_id) ON DELETE CASCADE;


--
-- Name: story_reference_assets story_reference_assets_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_reference_assets
    ADD CONSTRAINT story_reference_assets_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: story_scenes story_scenes_episode_id_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_scenes
    ADD CONSTRAINT story_scenes_episode_id_publisher_id_fkey FOREIGN KEY (episode_id, publisher_id) REFERENCES public.story_episodes(id, publisher_id) ON DELETE CASCADE;


--
-- Name: story_scenes story_scenes_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_scenes
    ADD CONSTRAINT story_scenes_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: story_shot_references story_shot_references_reference_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shot_references
    ADD CONSTRAINT story_shot_references_reference_asset_id_fkey FOREIGN KEY (reference_asset_id) REFERENCES public.story_reference_assets(id) ON DELETE CASCADE;


--
-- Name: story_shot_references story_shot_references_shot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shot_references
    ADD CONSTRAINT story_shot_references_shot_id_fkey FOREIGN KEY (shot_id) REFERENCES public.story_shots(id) ON DELETE CASCADE;


--
-- Name: story_shots story_shots_episode_id_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shots
    ADD CONSTRAINT story_shots_episode_id_publisher_id_fkey FOREIGN KEY (episode_id, publisher_id) REFERENCES public.story_episodes(id, publisher_id) ON DELETE CASCADE;


--
-- Name: story_shots story_shots_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shots
    ADD CONSTRAINT story_shots_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: story_shots story_shots_scene_id_episode_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shots
    ADD CONSTRAINT story_shots_scene_id_episode_id_fkey FOREIGN KEY (scene_id, episode_id) REFERENCES public.story_scenes(id, episode_id) ON DELETE CASCADE;


--
-- Name: story_shots story_shots_video_generation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_shots
    ADD CONSTRAINT story_shots_video_generation_id_fkey FOREIGN KEY (video_generation_id) REFERENCES public.ai_video_generations(id) ON DELETE SET NULL;


--
-- Name: system_template_layers system_template_layers_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_template_layers
    ADD CONSTRAINT system_template_layers_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.system_templates(id) ON DELETE CASCADE;


--
-- Name: ugc_reels ugc_reels_avatar_generation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ugc_reels
    ADD CONSTRAINT ugc_reels_avatar_generation_id_fkey FOREIGN KEY (avatar_generation_id) REFERENCES public.ai_avatar_generations(id) ON DELETE SET NULL;


--
-- Name: ugc_reels ugc_reels_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ugc_reels
    ADD CONSTRAINT ugc_reels_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_preferences user_preferences_publisher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_templates user_templates_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_templates
    ADD CONSTRAINT user_templates_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: video_ae_snapshots video_ae_snapshots_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_ae_snapshots
    ADD CONSTRAINT video_ae_snapshots_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.video_session_feedback(id);


--
-- Name: video_checkpoint_decisions video_checkpoint_decisions_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_checkpoint_decisions
    ADD CONSTRAINT video_checkpoint_decisions_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.video_session_feedback(id);


--
-- Name: video_post_pipeline_edits video_post_pipeline_edits_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_post_pipeline_edits
    ADD CONSTRAINT video_post_pipeline_edits_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.video_session_feedback(id);


--
-- Name: video_voices video_voices_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_voices
    ADD CONSTRAINT video_voices_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: videos videos_news_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_news_id_fkey FOREIGN KEY (news_id) REFERENCES public.news(news_id);


--
-- Name: videos videos_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);


--
-- Name: workspace_content_stats workspace_content_stats_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_content_stats
    ADD CONSTRAINT workspace_content_stats_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.client_workspaces(id);


--
-- Name: workspace_cost_ledger workspace_cost_ledger_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_cost_ledger
    ADD CONSTRAINT workspace_cost_ledger_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: workspace_cost_ledger workspace_cost_ledger_client_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_cost_ledger
    ADD CONSTRAINT workspace_cost_ledger_client_workspace_id_fkey FOREIGN KEY (client_workspace_id) REFERENCES public.client_workspaces(id) ON DELETE SET NULL;


--
-- Name: system_template_layers All authenticated users can read system template layers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "All authenticated users can read system template layers" ON public.system_template_layers FOR SELECT USING ((auth.role() = 'authenticated'::text));


--
-- Name: system_templates All authenticated users can read system templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "All authenticated users can read system templates" ON public.system_templates FOR SELECT USING ((auth.role() = 'authenticated'::text));


--
-- Name: video_overlay_templates Anyone can read active overlay templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Anyone can read active overlay templates" ON public.video_overlay_templates FOR SELECT USING ((status = 'active'::text));


--
-- Name: video_types Anyone can read active video types; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Anyone can read active video types" ON public.video_types FOR SELECT USING ((is_active = true));


--
-- Name: video_templates Public read active templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public read active templates" ON public.video_templates FOR SELECT USING ((status = 'active'::text));


--
-- Name: tts_voices Public read voices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public read voices" ON public.tts_voices FOR SELECT USING (true);


--
-- Name: api_keys Publishers delete own api keys; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Publishers delete own api keys" ON public.api_keys FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: api_keys Publishers insert own api keys; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Publishers insert own api keys" ON public.api_keys FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: api_keys Publishers read own api keys; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Publishers read own api keys" ON public.api_keys FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: api_keys Publishers update own api keys; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Publishers update own api keys" ON public.api_keys FOR UPDATE USING ((publisher_id = auth.uid())) WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: video_voices Read active voices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read active voices" ON public.video_voices FOR SELECT TO authenticated USING (((status = 'active'::text) AND ((is_default = true) OR (created_by IS NULL) OR (created_by = auth.uid()))));


--
-- Name: presenter_backgrounds Read backgrounds; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read backgrounds" ON public.presenter_backgrounds FOR SELECT USING (((publisher_id IS NULL) OR (publisher_id = auth.uid())));


--
-- Name: presenter_composites Read composites; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read composites" ON public.presenter_composites FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.presenters p
  WHERE ((p.id = presenter_composites.presenter_id) AND ((p.publisher_id IS NULL) OR (p.publisher_id = auth.uid()))))));


--
-- Name: presenters Read presenters; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read presenters" ON public.presenters FOR SELECT USING (((publisher_id IS NULL) OR (publisher_id = auth.uid())));


--
-- Name: podcast_episode_articles Service role can manage episode articles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can manage episode articles" ON public.podcast_episode_articles USING (true) WITH CHECK (true);


--
-- Name: client_workspace_audit_log Staff can insert audit log; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Staff can insert audit log" ON public.client_workspace_audit_log FOR INSERT TO authenticated WITH CHECK ((public.is_staff(auth.uid()) AND (changed_by = auth.uid())));


--
-- Name: client_interviews Staff can manage client_interviews; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Staff can manage client_interviews" ON public.client_interviews TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()));


--
-- Name: editorial_guideline_versions Staff can manage editorial_guideline_versions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Staff can manage editorial_guideline_versions" ON public.editorial_guideline_versions TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()));


--
-- Name: editorial_guidelines Staff can manage editorial_guidelines; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Staff can manage editorial_guidelines" ON public.editorial_guidelines TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()));


--
-- Name: client_workspace_audit_log Staff can read audit log; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Staff can read audit log" ON public.client_workspace_audit_log FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));


--
-- Name: cloned_voices Users can create their own cloned voices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can create their own cloned voices" ON public.cloned_voices FOR INSERT TO authenticated WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: figma_template_layers Users can delete layers of own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete layers of own templates" ON public.figma_template_layers FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.figma_templates
  WHERE ((figma_templates.id = figma_template_layers.template_id) AND (figma_templates.publisher_id = auth.uid())))));


--
-- Name: ai_image_generations Users can delete own ai images; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own ai images" ON public.ai_image_generations FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: ai_video_generations Users can delete own ai videos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own ai videos" ON public.ai_video_generations FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: document_chunks Users can delete own chunks; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own chunks" ON public.document_chunks FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: social_connections Users can delete own connections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own connections" ON public.social_connections FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: brand_documents Users can delete own documents; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own documents" ON public.brand_documents FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: podcast_episodes Users can delete own episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own episodes" ON public.podcast_episodes FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: brand_memory Users can delete own memory; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own memory" ON public.brand_memory FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: figma_templates Users can delete own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own templates" ON public.figma_templates FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: user_templates Users can delete own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own templates" ON public.user_templates FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: videos Users can delete own videos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own videos" ON public.videos FOR DELETE USING ((user_id = auth.uid()));


--
-- Name: cloned_voices Users can delete their own cloned voices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete their own cloned voices" ON public.cloned_voices FOR DELETE TO authenticated USING ((publisher_id = auth.uid()));


--
-- Name: figma_template_layers Users can insert layers for own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert layers for own templates" ON public.figma_template_layers FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.figma_templates
  WHERE ((figma_templates.id = figma_template_layers.template_id) AND (figma_templates.publisher_id = auth.uid())))));


--
-- Name: ai_image_generations Users can insert own ai images; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own ai images" ON public.ai_image_generations FOR INSERT WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: ai_video_generations Users can insert own ai videos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own ai videos" ON public.ai_video_generations FOR INSERT WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: document_chunks Users can insert own chunks; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own chunks" ON public.document_chunks FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: social_connections Users can insert own connections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own connections" ON public.social_connections FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: brand_documents Users can insert own documents; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own documents" ON public.brand_documents FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: podcast_episodes Users can insert own episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own episodes" ON public.podcast_episodes FOR INSERT WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: brand_memory Users can insert own memory; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own memory" ON public.brand_memory FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: user_preferences Users can insert own preferences; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own preferences" ON public.user_preferences FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: rag_query_logs Users can insert own query logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own query logs" ON public.rag_query_logs FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: figma_templates Users can insert own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own templates" ON public.figma_templates FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: user_templates Users can insert own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own templates" ON public.user_templates FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: videos Users can insert own videos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own videos" ON public.videos FOR INSERT WITH CHECK ((user_id = auth.uid()));


--
-- Name: content_output_posts Users can insert their own content output posts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert their own content output posts" ON public.content_output_posts FOR INSERT TO authenticated WITH CHECK (((publisher_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM (public.content_outputs co
     JOIN public.runs r ON ((r.id = co.run_id)))
  WHERE ((co.id = content_output_posts.content_output_id) AND (r.publisher_id = auth.uid()))))));


--
-- Name: social_connections Users can read own connections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can read own connections" ON public.social_connections FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: credits Users can read own credits; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can read own credits" ON public.credits FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: user_preferences Users can read own preferences; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can read own preferences" ON public.user_preferences FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: credit_transactions Users can read own transactions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can read own transactions" ON public.credit_transactions FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: cloned_voices Users can read their own cloned voices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can read their own cloned voices" ON public.cloned_voices FOR SELECT TO authenticated USING ((publisher_id = auth.uid()));


--
-- Name: content_output_posts Users can read their own content output posts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can read their own content output posts" ON public.content_output_posts FOR SELECT TO authenticated USING (((publisher_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM (public.content_outputs co
     JOIN public.runs r ON ((r.id = co.run_id)))
  WHERE ((co.id = content_output_posts.content_output_id) AND (r.publisher_id = auth.uid()))))));


--
-- Name: saved_articles Users can save articles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can save articles" ON public.saved_articles FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: saved_articles Users can unsave articles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can unsave articles" ON public.saved_articles FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: figma_template_layers Users can update layers of own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update layers of own templates" ON public.figma_template_layers FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.figma_templates
  WHERE ((figma_templates.id = figma_template_layers.template_id) AND (figma_templates.publisher_id = auth.uid())))));


--
-- Name: ai_image_generations Users can update own ai images; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own ai images" ON public.ai_image_generations FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: ai_video_generations Users can update own ai videos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own ai videos" ON public.ai_video_generations FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: social_connections Users can update own connections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own connections" ON public.social_connections FOR UPDATE USING ((publisher_id = auth.uid()));


--
-- Name: brand_documents Users can update own documents; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own documents" ON public.brand_documents FOR UPDATE USING ((auth.uid() = user_id));


--
-- Name: podcast_episodes Users can update own episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own episodes" ON public.podcast_episodes FOR UPDATE USING ((auth.uid() = publisher_id));


--
-- Name: brand_memory Users can update own memory; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own memory" ON public.brand_memory FOR UPDATE USING ((auth.uid() = user_id));


--
-- Name: notifications Users can update own notifications; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own notifications" ON public.notifications FOR UPDATE USING ((publisher_id = auth.uid())) WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: user_preferences Users can update own preferences; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own preferences" ON public.user_preferences FOR UPDATE USING ((publisher_id = auth.uid()));


--
-- Name: figma_templates Users can update own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own templates" ON public.figma_templates FOR UPDATE USING ((publisher_id = auth.uid()));


--
-- Name: user_templates Users can update own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own templates" ON public.user_templates FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: videos Users can update own videos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own videos" ON public.videos FOR UPDATE USING ((user_id = auth.uid()));


--
-- Name: cloned_voices Users can update their own cloned voices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update their own cloned voices" ON public.cloned_voices FOR UPDATE TO authenticated USING ((publisher_id = auth.uid())) WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: content_output_posts Users can update their own content output posts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update their own content output posts" ON public.content_output_posts FOR UPDATE TO authenticated USING (((publisher_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM (public.content_outputs co
     JOIN public.runs r ON ((r.id = co.run_id)))
  WHERE ((co.id = content_output_posts.content_output_id) AND (r.publisher_id = auth.uid())))))) WITH CHECK (((publisher_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM (public.content_outputs co
     JOIN public.runs r ON ((r.id = co.run_id)))
  WHERE ((co.id = content_output_posts.content_output_id) AND (r.publisher_id = auth.uid()))))));


--
-- Name: figma_template_layers Users can view layers of own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view layers of own templates" ON public.figma_template_layers FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.figma_templates
  WHERE ((figma_templates.id = figma_template_layers.template_id) AND (figma_templates.publisher_id = auth.uid())))));


--
-- Name: ai_avatar_generations Users can view own ai avatars; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own ai avatars" ON public.ai_avatar_generations FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: ai_image_generations Users can view own ai images; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own ai images" ON public.ai_image_generations FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: ai_video_generations Users can view own ai videos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own ai videos" ON public.ai_video_generations FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: document_chunks Users can view own chunks; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own chunks" ON public.document_chunks FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: credit_transactions Users can view own credit transactions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own credit transactions" ON public.credit_transactions FOR SELECT TO authenticated USING ((publisher_id = auth.uid()));


--
-- Name: credits Users can view own credits; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own credits" ON public.credits FOR SELECT TO authenticated USING ((publisher_id = auth.uid()));


--
-- Name: brand_documents Users can view own documents; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own documents" ON public.brand_documents FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: podcast_episode_articles Users can view own episode articles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own episode articles" ON public.podcast_episode_articles FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.podcast_episodes
  WHERE ((podcast_episodes.id = podcast_episode_articles.episode_id) AND (podcast_episodes.publisher_id = auth.uid())))));


--
-- Name: podcast_episodes Users can view own episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own episodes" ON public.podcast_episodes FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: brand_memory Users can view own memory; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own memory" ON public.brand_memory FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: notifications Users can view own notifications; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own notifications" ON public.notifications FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: rag_query_logs Users can view own query logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own query logs" ON public.rag_query_logs FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: ugc_reels Users can view own reels; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own reels" ON public.ugc_reels FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: saved_articles Users can view own saved articles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own saved articles" ON public.saved_articles FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: figma_templates Users can view own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own templates" ON public.figma_templates FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: user_templates Users can view own templates; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own templates" ON public.user_templates FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: videos Users can view own videos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own videos" ON public.videos FOR SELECT USING ((user_id = auth.uid()));


--
-- Name: presenter_backgrounds Users create own backgrounds; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users create own backgrounds" ON public.presenter_backgrounds FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: presenters Users create own presenters; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users create own presenters" ON public.presenters FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: video_voices Users create own voices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users create own voices" ON public.video_voices FOR INSERT TO authenticated WITH CHECK ((created_by = auth.uid()));


--
-- Name: presenter_backgrounds Users delete own backgrounds; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users delete own backgrounds" ON public.presenter_backgrounds FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: presenter_composites Users delete own composites; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users delete own composites" ON public.presenter_composites FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.presenters p
  WHERE ((p.id = presenter_composites.presenter_id) AND (p.publisher_id = auth.uid())))));


--
-- Name: presenters Users delete own presenters; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users delete own presenters" ON public.presenters FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: presenter_composites Users manage own composites; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users manage own composites" ON public.presenter_composites FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.presenters p
  WHERE ((p.id = presenter_composites.presenter_id) AND (p.publisher_id = auth.uid())))));


--
-- Name: presenter_backgrounds Users update own backgrounds; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users update own backgrounds" ON public.presenter_backgrounds FOR UPDATE USING ((publisher_id = auth.uid()));


--
-- Name: presenters Users update own presenters; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users update own presenters" ON public.presenters FOR UPDATE USING ((publisher_id = auth.uid()));


--
-- Name: video_voices Users update own voices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users update own voices" ON public.video_voices FOR UPDATE TO authenticated USING ((created_by = auth.uid())) WITH CHECK ((created_by = auth.uid()));


--
-- Name: agency_leads; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agency_leads ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_conversations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_conversations ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_avatar_generations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_avatar_generations ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_image_generations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_image_generations ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_video_generations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_video_generations ENABLE ROW LEVEL SECURITY;

--
-- Name: video_ae_snapshots anon_insert_ae_snapshots; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY anon_insert_ae_snapshots ON public.video_ae_snapshots FOR INSERT TO anon WITH CHECK (true);


--
-- Name: api_keys; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: api_lease_locks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.api_lease_locks ENABLE ROW LEVEL SECURITY;

--
-- Name: artifacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.artifacts ENABLE ROW LEVEL SECURITY;

--
-- Name: artifacts artifacts_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artifacts_delete_own ON public.artifacts FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.runs
  WHERE ((runs.id = artifacts.run_id) AND (runs.publisher_id = auth.uid())))));


--
-- Name: artifacts artifacts_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artifacts_insert_own ON public.artifacts FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.runs
  WHERE ((runs.id = artifacts.run_id) AND (runs.publisher_id = auth.uid())))));


--
-- Name: artifacts artifacts_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artifacts_select_own ON public.artifacts FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.runs
  WHERE ((runs.id = artifacts.run_id) AND (runs.publisher_id = auth.uid())))));


--
-- Name: artifacts artifacts_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artifacts_update_own ON public.artifacts FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.runs
  WHERE ((runs.id = artifacts.run_id) AND (runs.publisher_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.runs
  WHERE ((runs.id = artifacts.run_id) AND (runs.publisher_id = auth.uid())))));


--
-- Name: automations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.automations ENABLE ROW LEVEL SECURITY;

--
-- Name: automations automations_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY automations_delete_own ON public.automations FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: automations automations_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY automations_insert_own ON public.automations FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: automations automations_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY automations_select_own ON public.automations FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: automations automations_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY automations_update_own ON public.automations FOR UPDATE USING ((publisher_id = auth.uid()));


--
-- Name: brand_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.brand_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: brand_kits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.brand_kits ENABLE ROW LEVEL SECURITY;

--
-- Name: brand_kits brand_kits_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY brand_kits_delete_own ON public.brand_kits FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: brand_kits brand_kits_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY brand_kits_insert_own ON public.brand_kits FOR INSERT WITH CHECK ((publisher_id = auth.uid()));


--
-- Name: brand_kits brand_kits_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY brand_kits_select_own ON public.brand_kits FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: brand_kits brand_kits_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY brand_kits_update_own ON public.brand_kits FOR UPDATE USING ((publisher_id = auth.uid()));


--
-- Name: brand_memory; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.brand_memory ENABLE ROW LEVEL SECURITY;

--
-- Name: client_interviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_interviews ENABLE ROW LEVEL SECURITY;

--
-- Name: client_workspace_audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_workspace_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: client_workspaces; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_workspaces ENABLE ROW LEVEL SECURITY;

--
-- Name: cloned_voices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cloned_voices ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_approvals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_approvals ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_audit_chain_head; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_audit_chain_head ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_pieces; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_pieces ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_ruleset_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_ruleset_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_rulesets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_rulesets ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_workspace_approvers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_workspace_approvers ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_workspace_config; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_workspace_config ENABLE ROW LEVEL SECURITY;

--
-- Name: content_output_posts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_output_posts ENABLE ROW LEVEL SECURITY;

--
-- Name: content_outputs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_outputs ENABLE ROW LEVEL SECURITY;

--
-- Name: content_outputs content_outputs_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY content_outputs_insert_own ON public.content_outputs FOR INSERT TO authenticated WITH CHECK ((run_id IN ( SELECT runs.id
   FROM public.runs
  WHERE (runs.publisher_id = auth.uid()))));


--
-- Name: content_outputs content_outputs_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY content_outputs_select_own ON public.content_outputs FOR SELECT TO authenticated USING ((run_id IN ( SELECT runs.id
   FROM public.runs
  WHERE (runs.publisher_id = auth.uid()))));


--
-- Name: content_outputs content_outputs_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY content_outputs_update_own ON public.content_outputs FOR UPDATE TO authenticated USING ((run_id IN ( SELECT runs.id
   FROM public.runs
  WHERE (runs.publisher_id = auth.uid()))));


--
-- Name: credit_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: credits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.credits ENABLE ROW LEVEL SECURITY;

--
-- Name: document_chunks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;

--
-- Name: editorial_guideline_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.editorial_guideline_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: editorial_guidelines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.editorial_guidelines ENABLE ROW LEVEL SECURITY;

--
-- Name: video_checkpoint_decisions editors_can_insert_checkpoint_decisions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY editors_can_insert_checkpoint_decisions ON public.video_checkpoint_decisions FOR INSERT TO anon WITH CHECK (true);


--
-- Name: video_session_feedback editors_can_insert_feedback; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY editors_can_insert_feedback ON public.video_session_feedback FOR INSERT TO anon WITH CHECK (true);


--
-- Name: video_post_pipeline_edits editors_can_insert_post_edits; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY editors_can_insert_post_edits ON public.video_post_pipeline_edits FOR INSERT TO anon WITH CHECK (true);


--
-- Name: feed_articles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.feed_articles ENABLE ROW LEVEL SECURITY;

--
-- Name: feed_cluster_centroids; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.feed_cluster_centroids ENABLE ROW LEVEL SECURITY;

--
-- Name: feed_idea_cards; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.feed_idea_cards ENABLE ROW LEVEL SECURITY;

--
-- Name: figma_template_layers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.figma_template_layers ENABLE ROW LEVEL SECURITY;

--
-- Name: figma_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.figma_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: format_specs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.format_specs ENABLE ROW LEVEL SECURITY;

--
-- Name: format_specs format_specs_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY format_specs_select_authenticated ON public.format_specs FOR SELECT TO authenticated USING (true);


--
-- Name: investor_inquiries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.investor_inquiries ENABLE ROW LEVEL SECURITY;

--
-- Name: lens_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lens_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: lens_versions lens_versions_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY lens_versions_delete_own ON public.lens_versions FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.lenses
  WHERE ((lenses.id = lens_versions.lens_id) AND (lenses.publisher_id = auth.uid())))));


--
-- Name: lens_versions lens_versions_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY lens_versions_insert_own ON public.lens_versions FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.lenses
  WHERE ((lenses.id = lens_versions.lens_id) AND (lenses.publisher_id = auth.uid())))));


--
-- Name: lens_versions lens_versions_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY lens_versions_select_own ON public.lens_versions FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.lenses
  WHERE ((lenses.id = lens_versions.lens_id) AND (lenses.publisher_id = auth.uid())))));


--
-- Name: lens_versions lens_versions_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY lens_versions_update_own ON public.lens_versions FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.lenses
  WHERE ((lenses.id = lens_versions.lens_id) AND (lenses.publisher_id = auth.uid())))));


--
-- Name: lenses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lenses ENABLE ROW LEVEL SECURITY;

--
-- Name: lenses lenses_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY lenses_insert_own ON public.lenses FOR INSERT WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: lenses lenses_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY lenses_select_own ON public.lenses FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: lenses lenses_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY lenses_update_own ON public.lenses FOR UPDATE USING ((auth.uid() = publisher_id));


--
-- Name: news; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.news ENABLE ROW LEVEL SECURITY;

--
-- Name: news news_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY news_select_authenticated ON public.news FOR SELECT TO authenticated USING (true);


--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications notifications_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_delete_own ON public.notifications FOR DELETE USING ((publisher_id = auth.uid()));


--
-- Name: notifications notifications_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_select_own ON public.notifications FOR SELECT USING ((publisher_id = auth.uid()));


--
-- Name: notifications notifications_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_update_own ON public.notifications FOR UPDATE USING ((publisher_id = auth.uid()));


--
-- Name: client_workspaces owner_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_all ON public.client_workspaces TO authenticated USING (((created_by = ( SELECT auth.uid() AS uid)) AND (archived_at IS NULL))) WITH CHECK ((created_by = ( SELECT auth.uid() AS uid)));


--
-- Name: podcast_episode_articles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.podcast_episode_articles ENABLE ROW LEVEL SECURITY;

--
-- Name: podcast_episodes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.podcast_episodes ENABLE ROW LEVEL SECURITY;

--
-- Name: presenter_backgrounds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.presenter_backgrounds ENABLE ROW LEVEL SECURITY;

--
-- Name: presenter_composites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.presenter_composites ENABLE ROW LEVEL SECURITY;

--
-- Name: presenters; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.presenters ENABLE ROW LEVEL SECURITY;

--
-- Name: prompt_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.prompt_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: prompt_versions prompt_versions_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY prompt_versions_select_authenticated ON public.prompt_versions FOR SELECT TO authenticated USING (true);


--
-- Name: publishers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.publishers ENABLE ROW LEVEL SECURITY;

--
-- Name: publishers publishers_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY publishers_delete_own ON public.publishers FOR DELETE USING ((auth.uid() = id));


--
-- Name: publishers publishers_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY publishers_insert_own ON public.publishers FOR INSERT WITH CHECK ((auth.uid() = id));


--
-- Name: publishers publishers_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY publishers_select_own ON public.publishers FOR SELECT USING ((auth.uid() = id));


--
-- Name: publishers publishers_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY publishers_update_own ON public.publishers FOR UPDATE USING ((auth.uid() = id));


--
-- Name: rag_query_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.rag_query_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_approvals read approvals in workspace; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read approvals in workspace" ON public.compliance_approvals FOR SELECT TO authenticated USING ((public.is_staff(auth.uid()) OR public.is_workspace_approver(auth.uid(), client_workspace_id)));


--
-- Name: compliance_audit_log read audit log in workspace; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read audit log in workspace" ON public.compliance_audit_log FOR SELECT TO authenticated USING ((public.is_staff(auth.uid()) OR public.is_workspace_approver(auth.uid(), client_workspace_id)));


--
-- Name: compliance_rulesets read baseline or staff rulesets; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read baseline or staff rulesets" ON public.compliance_rulesets FOR SELECT TO authenticated USING (((client_workspace_id IS NULL) OR public.is_staff(auth.uid())));


--
-- Name: feed_idea_cards read idea cards in workspace; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read idea cards in workspace" ON public.feed_idea_cards FOR SELECT TO authenticated USING ((public.is_staff(auth.uid()) OR public.is_workspace_approver(auth.uid(), client_workspace_id)));


--
-- Name: compliance_workspace_approvers read own or staff approvers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own or staff approvers" ON public.compliance_workspace_approvers FOR SELECT TO authenticated USING (((approver_id = auth.uid()) OR public.is_staff(auth.uid())));


--
-- Name: compliance_pieces read pieces in workspace; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read pieces in workspace" ON public.compliance_pieces FOR SELECT TO authenticated USING ((public.is_staff(auth.uid()) OR (created_by = auth.uid()) OR public.is_workspace_approver(auth.uid(), client_workspace_id)));


--
-- Name: runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.runs ENABLE ROW LEVEL SECURITY;

--
-- Name: runs runs_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY runs_delete_own ON public.runs FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: runs runs_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY runs_insert_own ON public.runs FOR INSERT WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: runs runs_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY runs_select_own ON public.runs FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: runs runs_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY runs_update_own ON public.runs FOR UPDATE USING ((auth.uid() = publisher_id));


--
-- Name: saved_articles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.saved_articles ENABLE ROW LEVEL SECURITY;

--
-- Name: video_engagement service_role_full_access; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_role_full_access ON public.video_engagement TO service_role USING (true) WITH CHECK (true);


--
-- Name: voice_samples service_role_full_access; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_role_full_access ON public.voice_samples TO service_role USING (true) WITH CHECK (true);


--
-- Name: video_ae_snapshots service_role_full_ae_snapshots; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_role_full_ae_snapshots ON public.video_ae_snapshots TO service_role USING (true) WITH CHECK (true);


--
-- Name: social_connections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_connections ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_audit_chain_head staff read chain head; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "staff read chain head" ON public.compliance_audit_chain_head FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));


--
-- Name: compliance_workspace_config staff read compliance config; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "staff read compliance config" ON public.compliance_workspace_config FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));


--
-- Name: feed_articles staff read feed articles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "staff read feed articles" ON public.feed_articles FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));


--
-- Name: feed_cluster_centroids staff read feed centroids; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "staff read feed centroids" ON public.feed_cluster_centroids FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));


--
-- Name: compliance_rules staff read rules; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "staff read rules" ON public.compliance_rules FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));


--
-- Name: compliance_ruleset_snapshots staff read snapshots; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "staff read snapshots" ON public.compliance_ruleset_snapshots FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));


--
-- Name: story_episodes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.story_episodes ENABLE ROW LEVEL SECURITY;

--
-- Name: story_episodes story_episodes_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_episodes_delete ON public.story_episodes FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: story_episodes story_episodes_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_episodes_insert ON public.story_episodes FOR INSERT WITH CHECK (((auth.uid() = publisher_id) AND (EXISTS ( SELECT 1
   FROM public.story_projects p
  WHERE ((p.id = story_episodes.project_id) AND (p.publisher_id = auth.uid()))))));


--
-- Name: story_episodes story_episodes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_episodes_select ON public.story_episodes FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: story_episodes story_episodes_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_episodes_update ON public.story_episodes FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: story_projects; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.story_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: story_projects story_projects_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_projects_delete ON public.story_projects FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: story_projects story_projects_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_projects_insert ON public.story_projects FOR INSERT WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: story_projects story_projects_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_projects_select ON public.story_projects FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: story_projects story_projects_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_projects_update ON public.story_projects FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: story_reference_assets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.story_reference_assets ENABLE ROW LEVEL SECURITY;

--
-- Name: story_reference_assets story_reference_assets_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_reference_assets_delete ON public.story_reference_assets FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: story_reference_assets story_reference_assets_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_reference_assets_insert ON public.story_reference_assets FOR INSERT WITH CHECK (((auth.uid() = publisher_id) AND (EXISTS ( SELECT 1
   FROM public.story_projects p
  WHERE ((p.id = story_reference_assets.project_id) AND (p.publisher_id = auth.uid()))))));


--
-- Name: story_reference_assets story_reference_assets_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_reference_assets_select ON public.story_reference_assets FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: story_reference_assets story_reference_assets_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_reference_assets_update ON public.story_reference_assets FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: story_scenes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.story_scenes ENABLE ROW LEVEL SECURITY;

--
-- Name: story_scenes story_scenes_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_scenes_delete ON public.story_scenes FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: story_scenes story_scenes_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_scenes_insert ON public.story_scenes FOR INSERT WITH CHECK (((auth.uid() = publisher_id) AND (EXISTS ( SELECT 1
   FROM public.story_episodes e
  WHERE ((e.id = story_scenes.episode_id) AND (e.publisher_id = auth.uid()))))));


--
-- Name: story_scenes story_scenes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_scenes_select ON public.story_scenes FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: story_scenes story_scenes_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_scenes_update ON public.story_scenes FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: story_shot_references; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.story_shot_references ENABLE ROW LEVEL SECURITY;

--
-- Name: story_shot_references story_shot_references_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_shot_references_delete ON public.story_shot_references FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.story_shots s
  WHERE ((s.id = story_shot_references.shot_id) AND (s.publisher_id = auth.uid())))));


--
-- Name: story_shot_references story_shot_references_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_shot_references_insert ON public.story_shot_references FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM ((public.story_shots s
     JOIN public.story_episodes e ON ((e.id = s.episode_id)))
     JOIN public.story_reference_assets a ON ((a.id = story_shot_references.reference_asset_id)))
  WHERE ((s.id = story_shot_references.shot_id) AND (s.publisher_id = auth.uid()) AND (a.publisher_id = auth.uid()) AND (a.project_id = e.project_id)))));


--
-- Name: story_shot_references story_shot_references_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_shot_references_select ON public.story_shot_references FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.story_shots s
  WHERE ((s.id = story_shot_references.shot_id) AND (s.publisher_id = auth.uid())))));


--
-- Name: story_shots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.story_shots ENABLE ROW LEVEL SECURITY;

--
-- Name: story_shots story_shots_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_shots_delete ON public.story_shots FOR DELETE USING ((auth.uid() = publisher_id));


--
-- Name: story_shots story_shots_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_shots_insert ON public.story_shots FOR INSERT WITH CHECK (((auth.uid() = publisher_id) AND (EXISTS ( SELECT 1
   FROM public.story_scenes sc
  WHERE ((sc.id = story_shots.scene_id) AND (sc.episode_id = sc.episode_id) AND (sc.publisher_id = auth.uid()))))));


--
-- Name: story_shots story_shots_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_shots_select ON public.story_shots FOR SELECT USING ((auth.uid() = publisher_id));


--
-- Name: story_shots story_shots_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_shots_update ON public.story_shots FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));


--
-- Name: system_template_layers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.system_template_layers ENABLE ROW LEVEL SECURITY;

--
-- Name: system_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.system_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.templates ENABLE ROW LEVEL SECURITY;

--
-- Name: templates templates_select_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY templates_select_all ON public.templates FOR SELECT USING (true);


--
-- Name: tts_voices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tts_voices ENABLE ROW LEVEL SECURITY;

--
-- Name: ugc_reels; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ugc_reels ENABLE ROW LEVEL SECURITY;

--
-- Name: user_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: vid_skill_brand_pack_audit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vid_skill_brand_pack_audit ENABLE ROW LEVEL SECURITY;

--
-- Name: vid_skill_brand_pack_audit vid_skill_brand_pack_audit_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vid_skill_brand_pack_audit_insert ON public.vid_skill_brand_pack_audit FOR INSERT TO authenticated, anon, service_role WITH CHECK (true);


--
-- Name: vid_skill_brand_pack_audit vid_skill_brand_pack_audit_select_service; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vid_skill_brand_pack_audit_select_service ON public.vid_skill_brand_pack_audit FOR SELECT TO service_role USING (true);


--
-- Name: video_ae_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_ae_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: video_checkpoint_decisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_checkpoint_decisions ENABLE ROW LEVEL SECURITY;

--
-- Name: video_engagement; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_engagement ENABLE ROW LEVEL SECURITY;

--
-- Name: video_overlay_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_overlay_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: video_post_pipeline_edits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_post_pipeline_edits ENABLE ROW LEVEL SECURITY;

--
-- Name: video_session_feedback; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_session_feedback ENABLE ROW LEVEL SECURITY;

--
-- Name: video_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: video_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_types ENABLE ROW LEVEL SECURITY;

--
-- Name: video_voices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_voices ENABLE ROW LEVEL SECURITY;

--
-- Name: videos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;

--
-- Name: voice_samples; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.voice_samples ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_content_stats; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_content_stats ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_cost_ledger; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_cost_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_cost_ledger workspace_cost_ledger_staff_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_cost_ledger_staff_select ON public.workspace_cost_ledger FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));


--
-- Name: agent_conversations workspace_owner_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_owner_all ON public.agent_conversations TO authenticated USING ((workspace_id IN ( SELECT client_workspaces.id
   FROM public.client_workspaces
  WHERE ((client_workspaces.created_by = ( SELECT auth.uid() AS uid)) AND (client_workspaces.archived_at IS NULL)))));


--
-- Name: agent_messages workspace_owner_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_owner_all ON public.agent_messages TO authenticated USING ((workspace_id IN ( SELECT client_workspaces.id
   FROM public.client_workspaces
  WHERE ((client_workspaces.created_by = ( SELECT auth.uid() AS uid)) AND (client_workspaces.archived_at IS NULL)))));


--
-- Name: agent_tasks workspace_owner_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_owner_all ON public.agent_tasks TO authenticated USING ((workspace_id IN ( SELECT client_workspaces.id
   FROM public.client_workspaces
  WHERE (client_workspaces.created_by = ( SELECT auth.uid() AS uid)))));


--
-- Name: workspace_content_stats workspace_owner_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_owner_select ON public.workspace_content_stats FOR SELECT TO authenticated USING ((workspace_id IN ( SELECT client_workspaces.id
   FROM public.client_workspaces
  WHERE ((client_workspaces.created_by = ( SELECT auth.uid() AS uid)) AND (client_workspaces.archived_at IS NULL)))));


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: FUNCTION add_credits(p_publisher_id uuid, p_amount integer, p_description text, p_stripe_payment_id text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.add_credits(p_publisher_id uuid, p_amount integer, p_description text, p_stripe_payment_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_credits(p_publisher_id uuid, p_amount integer, p_description text, p_stripe_payment_id text) TO service_role;


--
-- Name: FUNCTION append_compliance_audit_and_transition(p_client_workspace_id uuid, p_compliance_piece_id uuid, p_expected_version integer, p_new_status text, p_action text, p_decision text, p_actor_id uuid, p_ruleset_snapshot_id uuid, p_rendered_output_hash text, p_content jsonb, p_content_canonical text, p_payload_hmac text, p_hmac_key_version integer, p_hmac_schema_version integer, p_genesis_prev_hash text, p_approval jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.append_compliance_audit_and_transition(p_client_workspace_id uuid, p_compliance_piece_id uuid, p_expected_version integer, p_new_status text, p_action text, p_decision text, p_actor_id uuid, p_ruleset_snapshot_id uuid, p_rendered_output_hash text, p_content jsonb, p_content_canonical text, p_payload_hmac text, p_hmac_key_version integer, p_hmac_schema_version integer, p_genesis_prev_hash text, p_approval jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.append_compliance_audit_and_transition(p_client_workspace_id uuid, p_compliance_piece_id uuid, p_expected_version integer, p_new_status text, p_action text, p_decision text, p_actor_id uuid, p_ruleset_snapshot_id uuid, p_rendered_output_hash text, p_content jsonb, p_content_canonical text, p_payload_hmac text, p_hmac_key_version integer, p_hmac_schema_version integer, p_genesis_prev_hash text, p_approval jsonb) TO service_role;


--
-- Name: FUNCTION block_compliance_audit_mutation(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.block_compliance_audit_mutation() TO anon;
GRANT ALL ON FUNCTION public.block_compliance_audit_mutation() TO authenticated;
GRANT ALL ON FUNCTION public.block_compliance_audit_mutation() TO service_role;


--
-- Name: FUNCTION broadcast_agent_message(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.broadcast_agent_message() FROM PUBLIC;
GRANT ALL ON FUNCTION public.broadcast_agent_message() TO service_role;


--
-- Name: FUNCTION deduct_credit(p_publisher_id uuid, p_run_id uuid, p_description text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.deduct_credit(p_publisher_id uuid, p_run_id uuid, p_description text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.deduct_credit(p_publisher_id uuid, p_run_id uuid, p_description text) TO service_role;


--
-- Name: FUNCTION deduct_credits(p_publisher_id uuid, p_amount integer, p_description text, p_related_id uuid, p_dedupe_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.deduct_credits(p_publisher_id uuid, p_amount integer, p_description text, p_related_id uuid, p_dedupe_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.deduct_credits(p_publisher_id uuid, p_amount integer, p_description text, p_related_id uuid, p_dedupe_id uuid) TO service_role;


--
-- Name: FUNCTION enforce_jurisdiction_set_no_exempt_pieces(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.enforce_jurisdiction_set_no_exempt_pieces() FROM PUBLIC;
GRANT ALL ON FUNCTION public.enforce_jurisdiction_set_no_exempt_pieces() TO service_role;


--
-- Name: FUNCTION enforce_regulated_piece_status(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.enforce_regulated_piece_status() FROM PUBLIC;
GRANT ALL ON FUNCTION public.enforce_regulated_piece_status() TO service_role;


--
-- Name: FUNCTION feed_nearest_centroid(query_embedding public.vector, p_jurisdiction text, match_threshold double precision, p_window_start timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.feed_nearest_centroid(query_embedding public.vector, p_jurisdiction text, match_threshold double precision, p_window_start timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.feed_nearest_centroid(query_embedding public.vector, p_jurisdiction text, match_threshold double precision, p_window_start timestamp with time zone) TO service_role;


--
-- Name: FUNCTION handle_graphic_image_upload(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.handle_graphic_image_upload() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_graphic_image_upload() TO service_role;


--
-- Name: FUNCTION handle_new_user(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;


--
-- Name: FUNCTION immutable_array_to_text(arr text[]); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.immutable_array_to_text(arr text[]) TO anon;
GRANT ALL ON FUNCTION public.immutable_array_to_text(arr text[]) TO authenticated;
GRANT ALL ON FUNCTION public.immutable_array_to_text(arr text[]) TO service_role;


--
-- Name: FUNCTION increment_client_workspace_version(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.increment_client_workspace_version() TO anon;
GRANT ALL ON FUNCTION public.increment_client_workspace_version() TO authenticated;
GRANT ALL ON FUNCTION public.increment_client_workspace_version() TO service_role;


--
-- Name: FUNCTION is_staff(uid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_staff(uid uuid) TO anon;
GRANT ALL ON FUNCTION public.is_staff(uid uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_staff(uid uuid) TO service_role;


--
-- Name: FUNCTION is_workspace_approver(p_uid uuid, p_workspace_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_workspace_approver(p_uid uuid, p_workspace_id uuid) TO anon;
GRANT ALL ON FUNCTION public.is_workspace_approver(p_uid uuid, p_workspace_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_workspace_approver(p_uid uuid, p_workspace_id uuid) TO service_role;


--
-- Name: FUNCTION prevent_avatar_consent_change(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.prevent_avatar_consent_change() TO anon;
GRANT ALL ON FUNCTION public.prevent_avatar_consent_change() TO authenticated;
GRANT ALL ON FUNCTION public.prevent_avatar_consent_change() TO service_role;


--
-- Name: FUNCTION prevent_self_grant_approver(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.prevent_self_grant_approver() TO anon;
GRANT ALL ON FUNCTION public.prevent_self_grant_approver() TO authenticated;
GRANT ALL ON FUNCTION public.prevent_self_grant_approver() TO service_role;


--
-- Name: FUNCTION prevent_self_update_full_platform_access(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.prevent_self_update_full_platform_access() TO anon;
GRANT ALL ON FUNCTION public.prevent_self_update_full_platform_access() TO authenticated;
GRANT ALL ON FUNCTION public.prevent_self_update_full_platform_access() TO service_role;


--
-- Name: FUNCTION prevent_self_update_is_staff(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.prevent_self_update_is_staff() TO anon;
GRANT ALL ON FUNCTION public.prevent_self_update_is_staff() TO authenticated;
GRANT ALL ON FUNCTION public.prevent_self_update_is_staff() TO service_role;


--
-- Name: FUNCTION prevent_slug_change(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.prevent_slug_change() TO anon;
GRANT ALL ON FUNCTION public.prevent_slug_change() TO authenticated;
GRANT ALL ON FUNCTION public.prevent_slug_change() TO service_role;


--
-- Name: FUNCTION promote_master_to_definitive(p_lens_id uuid, p_version_id uuid, p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.promote_master_to_definitive(p_lens_id uuid, p_version_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.promote_master_to_definitive(p_lens_id uuid, p_version_id uuid, p_user_id uuid) TO service_role;


--
-- Name: FUNCTION refund_avatar_credits(p_publisher_id uuid, p_amount integer, p_description text, p_avatar_gen_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refund_avatar_credits(p_publisher_id uuid, p_amount integer, p_description text, p_avatar_gen_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_avatar_credits(p_publisher_id uuid, p_amount integer, p_description text, p_avatar_gen_id uuid) TO service_role;


--
-- Name: FUNCTION refund_credit(p_publisher_id uuid, p_run_id uuid, p_description text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refund_credit(p_publisher_id uuid, p_run_id uuid, p_description text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_credit(p_publisher_id uuid, p_run_id uuid, p_description text) TO service_role;


--
-- Name: FUNCTION refund_credits(p_publisher_id uuid, p_amount integer, p_description text, p_related_id uuid, p_video_gen_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refund_credits(p_publisher_id uuid, p_amount integer, p_description text, p_related_id uuid, p_video_gen_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_credits(p_publisher_id uuid, p_amount integer, p_description text, p_related_id uuid, p_video_gen_id uuid) TO service_role;


--
-- Name: FUNCTION release_api_lease(p_scope text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_api_lease(p_scope text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_api_lease(p_scope text) TO service_role;


--
-- Name: TABLE editorial_guideline_versions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.editorial_guideline_versions TO anon;
GRANT ALL ON TABLE public.editorial_guideline_versions TO authenticated;
GRANT ALL ON TABLE public.editorial_guideline_versions TO service_role;


--
-- Name: FUNCTION replace_current_editorial_guideline_version(p_guideline_id uuid, p_json_payload jsonb, p_created_by uuid, p_is_approved boolean, p_version_number integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.replace_current_editorial_guideline_version(p_guideline_id uuid, p_json_payload jsonb, p_created_by uuid, p_is_approved boolean, p_version_number integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.replace_current_editorial_guideline_version(p_guideline_id uuid, p_json_payload jsonb, p_created_by uuid, p_is_approved boolean, p_version_number integer) TO service_role;


--
-- Name: FUNCTION search_brand_knowledge(query_embedding public.vector, match_user_id uuid, match_count integer, match_threshold double precision); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.search_brand_knowledge(query_embedding public.vector, match_user_id uuid, match_count integer, match_threshold double precision) TO anon;
GRANT ALL ON FUNCTION public.search_brand_knowledge(query_embedding public.vector, match_user_id uuid, match_count integer, match_threshold double precision) TO authenticated;
GRANT ALL ON FUNCTION public.search_brand_knowledge(query_embedding public.vector, match_user_id uuid, match_count integer, match_threshold double precision) TO service_role;


--
-- Name: FUNCTION search_news(q text, days integer); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.search_news(q text, days integer) TO anon;
GRANT ALL ON FUNCTION public.search_news(q text, days integer) TO authenticated;
GRANT ALL ON FUNCTION public.search_news(q text, days integer) TO service_role;


--
-- Name: FUNCTION set_client_interview_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_client_interview_updated_at() TO anon;
GRANT ALL ON FUNCTION public.set_client_interview_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.set_client_interview_updated_at() TO service_role;


--
-- Name: FUNCTION set_content_output_posts_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_content_output_posts_updated_at() TO anon;
GRANT ALL ON FUNCTION public.set_content_output_posts_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.set_content_output_posts_updated_at() TO service_role;


--
-- Name: FUNCTION set_editorial_guideline_version_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_editorial_guideline_version_updated_at() TO anon;
GRANT ALL ON FUNCTION public.set_editorial_guideline_version_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.set_editorial_guideline_version_updated_at() TO service_role;


--
-- Name: FUNCTION story_studio_block_client_writes(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.story_studio_block_client_writes() FROM PUBLIC;
GRANT ALL ON FUNCTION public.story_studio_block_client_writes() TO service_role;


--
-- Name: FUNCTION touch_api_key_last_used(p_key_hash text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.touch_api_key_last_used(p_key_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.touch_api_key_last_used(p_key_hash text) TO service_role;


--
-- Name: FUNCTION try_acquire_api_lease(p_scope text, p_ttl_seconds integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.try_acquire_api_lease(p_scope text, p_ttl_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.try_acquire_api_lease(p_scope text, p_ttl_seconds integer) TO service_role;


--
-- Name: FUNCTION try_claim_post_upload(p_publisher_id uuid, p_content_output_id uuid, p_platform text, p_post_type text, p_payload jsonb); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.try_claim_post_upload(p_publisher_id uuid, p_content_output_id uuid, p_platform text, p_post_type text, p_payload jsonb) TO anon;
GRANT ALL ON FUNCTION public.try_claim_post_upload(p_publisher_id uuid, p_content_output_id uuid, p_platform text, p_post_type text, p_payload jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.try_claim_post_upload(p_publisher_id uuid, p_content_output_id uuid, p_platform text, p_post_type text, p_payload jsonb) TO service_role;


--
-- Name: FUNCTION update_figma_templates_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.update_figma_templates_updated_at() TO anon;
GRANT ALL ON FUNCTION public.update_figma_templates_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_figma_templates_updated_at() TO service_role;


--
-- Name: FUNCTION update_updated_at_column(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.update_updated_at_column() TO anon;
GRANT ALL ON FUNCTION public.update_updated_at_column() TO authenticated;
GRANT ALL ON FUNCTION public.update_updated_at_column() TO service_role;


--
-- Name: FUNCTION update_workspace_content_stats(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_workspace_content_stats() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_workspace_content_stats() TO service_role;


--
-- Name: FUNCTION video_engagement_set_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.video_engagement_set_updated_at() TO anon;
GRANT ALL ON FUNCTION public.video_engagement_set_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.video_engagement_set_updated_at() TO service_role;


--
-- Name: FUNCTION video_overlay_fields_valid(fields jsonb); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.video_overlay_fields_valid(fields jsonb) TO anon;
GRANT ALL ON FUNCTION public.video_overlay_fields_valid(fields jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.video_overlay_fields_valid(fields jsonb) TO service_role;


--
-- Name: TABLE agency_leads; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.agency_leads TO anon;
GRANT ALL ON TABLE public.agency_leads TO authenticated;
GRANT ALL ON TABLE public.agency_leads TO service_role;


--
-- Name: TABLE agent_conversations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.agent_conversations TO anon;
GRANT ALL ON TABLE public.agent_conversations TO authenticated;
GRANT ALL ON TABLE public.agent_conversations TO service_role;


--
-- Name: TABLE agent_messages; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.agent_messages TO anon;
GRANT ALL ON TABLE public.agent_messages TO authenticated;
GRANT ALL ON TABLE public.agent_messages TO service_role;


--
-- Name: TABLE agent_tasks; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.agent_tasks TO anon;
GRANT ALL ON TABLE public.agent_tasks TO authenticated;
GRANT ALL ON TABLE public.agent_tasks TO service_role;


--
-- Name: TABLE ai_avatar_generations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ai_avatar_generations TO anon;
GRANT ALL ON TABLE public.ai_avatar_generations TO authenticated;
GRANT ALL ON TABLE public.ai_avatar_generations TO service_role;


--
-- Name: TABLE ai_image_generations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ai_image_generations TO anon;
GRANT ALL ON TABLE public.ai_image_generations TO authenticated;
GRANT ALL ON TABLE public.ai_image_generations TO service_role;


--
-- Name: TABLE ai_video_generations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ai_video_generations TO anon;
GRANT ALL ON TABLE public.ai_video_generations TO authenticated;
GRANT ALL ON TABLE public.ai_video_generations TO service_role;


--
-- Name: TABLE api_keys; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.api_keys TO authenticated;
GRANT ALL ON TABLE public.api_keys TO service_role;


--
-- Name: TABLE api_lease_locks; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.api_lease_locks TO anon;
GRANT ALL ON TABLE public.api_lease_locks TO authenticated;
GRANT ALL ON TABLE public.api_lease_locks TO service_role;


--
-- Name: TABLE artifacts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.artifacts TO anon;
GRANT ALL ON TABLE public.artifacts TO authenticated;
GRANT ALL ON TABLE public.artifacts TO service_role;


--
-- Name: TABLE automations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.automations TO anon;
GRANT ALL ON TABLE public.automations TO authenticated;
GRANT ALL ON TABLE public.automations TO service_role;


--
-- Name: TABLE brand_documents; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.brand_documents TO anon;
GRANT ALL ON TABLE public.brand_documents TO authenticated;
GRANT ALL ON TABLE public.brand_documents TO service_role;


--
-- Name: TABLE brand_kits; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.brand_kits TO anon;
GRANT ALL ON TABLE public.brand_kits TO authenticated;
GRANT ALL ON TABLE public.brand_kits TO service_role;


--
-- Name: TABLE brand_memory; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.brand_memory TO anon;
GRANT ALL ON TABLE public.brand_memory TO authenticated;
GRANT ALL ON TABLE public.brand_memory TO service_role;


--
-- Name: TABLE client_interviews; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.client_interviews TO anon;
GRANT ALL ON TABLE public.client_interviews TO authenticated;
GRANT ALL ON TABLE public.client_interviews TO service_role;


--
-- Name: TABLE client_workspace_audit_log; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.client_workspace_audit_log TO anon;
GRANT ALL ON TABLE public.client_workspace_audit_log TO authenticated;
GRANT ALL ON TABLE public.client_workspace_audit_log TO service_role;


--
-- Name: TABLE client_workspaces; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.client_workspaces TO anon;
GRANT ALL ON TABLE public.client_workspaces TO authenticated;
GRANT ALL ON TABLE public.client_workspaces TO service_role;


--
-- Name: TABLE cloned_voices; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.cloned_voices TO anon;
GRANT ALL ON TABLE public.cloned_voices TO authenticated;
GRANT ALL ON TABLE public.cloned_voices TO service_role;


--
-- Name: TABLE compliance_approvals; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.compliance_approvals TO anon;
GRANT ALL ON TABLE public.compliance_approvals TO authenticated;
GRANT ALL ON TABLE public.compliance_approvals TO service_role;


--
-- Name: TABLE compliance_audit_chain_head; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.compliance_audit_chain_head TO anon;
GRANT ALL ON TABLE public.compliance_audit_chain_head TO authenticated;
GRANT ALL ON TABLE public.compliance_audit_chain_head TO service_role;


--
-- Name: TABLE compliance_audit_log; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.compliance_audit_log TO anon;
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.compliance_audit_log TO authenticated;
GRANT ALL ON TABLE public.compliance_audit_log TO service_role;


--
-- Name: TABLE compliance_pieces; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.compliance_pieces TO anon;
GRANT ALL ON TABLE public.compliance_pieces TO authenticated;
GRANT ALL ON TABLE public.compliance_pieces TO service_role;


--
-- Name: TABLE compliance_rules; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.compliance_rules TO anon;
GRANT ALL ON TABLE public.compliance_rules TO authenticated;
GRANT ALL ON TABLE public.compliance_rules TO service_role;


--
-- Name: TABLE compliance_ruleset_snapshots; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.compliance_ruleset_snapshots TO anon;
GRANT ALL ON TABLE public.compliance_ruleset_snapshots TO authenticated;
GRANT ALL ON TABLE public.compliance_ruleset_snapshots TO service_role;


--
-- Name: TABLE compliance_rulesets; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.compliance_rulesets TO anon;
GRANT ALL ON TABLE public.compliance_rulesets TO authenticated;
GRANT ALL ON TABLE public.compliance_rulesets TO service_role;


--
-- Name: TABLE compliance_workspace_approvers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.compliance_workspace_approvers TO anon;
GRANT ALL ON TABLE public.compliance_workspace_approvers TO authenticated;
GRANT ALL ON TABLE public.compliance_workspace_approvers TO service_role;


--
-- Name: TABLE compliance_workspace_config; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.compliance_workspace_config TO anon;
GRANT ALL ON TABLE public.compliance_workspace_config TO authenticated;
GRANT ALL ON TABLE public.compliance_workspace_config TO service_role;


--
-- Name: TABLE content_output_posts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.content_output_posts TO anon;
GRANT ALL ON TABLE public.content_output_posts TO authenticated;
GRANT ALL ON TABLE public.content_output_posts TO service_role;


--
-- Name: TABLE content_outputs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.content_outputs TO anon;
GRANT ALL ON TABLE public.content_outputs TO authenticated;
GRANT ALL ON TABLE public.content_outputs TO service_role;


--
-- Name: TABLE credit_transactions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.credit_transactions TO anon;
GRANT ALL ON TABLE public.credit_transactions TO authenticated;
GRANT ALL ON TABLE public.credit_transactions TO service_role;


--
-- Name: TABLE credits; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.credits TO anon;
GRANT ALL ON TABLE public.credits TO authenticated;
GRANT ALL ON TABLE public.credits TO service_role;


--
-- Name: TABLE credits_with_user; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.credits_with_user TO anon;
GRANT ALL ON TABLE public.credits_with_user TO authenticated;
GRANT ALL ON TABLE public.credits_with_user TO service_role;


--
-- Name: TABLE document_chunks; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.document_chunks TO anon;
GRANT ALL ON TABLE public.document_chunks TO authenticated;
GRANT ALL ON TABLE public.document_chunks TO service_role;


--
-- Name: TABLE editorial_guidelines; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.editorial_guidelines TO anon;
GRANT ALL ON TABLE public.editorial_guidelines TO authenticated;
GRANT ALL ON TABLE public.editorial_guidelines TO service_role;


--
-- Name: TABLE feed_articles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.feed_articles TO anon;
GRANT ALL ON TABLE public.feed_articles TO authenticated;
GRANT ALL ON TABLE public.feed_articles TO service_role;


--
-- Name: TABLE feed_cluster_centroids; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.feed_cluster_centroids TO anon;
GRANT ALL ON TABLE public.feed_cluster_centroids TO authenticated;
GRANT ALL ON TABLE public.feed_cluster_centroids TO service_role;


--
-- Name: TABLE feed_idea_cards; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.feed_idea_cards TO anon;
GRANT ALL ON TABLE public.feed_idea_cards TO authenticated;
GRANT ALL ON TABLE public.feed_idea_cards TO service_role;


--
-- Name: TABLE figma_template_layers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.figma_template_layers TO anon;
GRANT ALL ON TABLE public.figma_template_layers TO authenticated;
GRANT ALL ON TABLE public.figma_template_layers TO service_role;


--
-- Name: TABLE figma_templates; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.figma_templates TO anon;
GRANT ALL ON TABLE public.figma_templates TO authenticated;
GRANT ALL ON TABLE public.figma_templates TO service_role;


--
-- Name: TABLE format_specs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.format_specs TO anon;
GRANT ALL ON TABLE public.format_specs TO authenticated;
GRANT ALL ON TABLE public.format_specs TO service_role;


--
-- Name: TABLE investor_inquiries; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.investor_inquiries TO service_role;


--
-- Name: TABLE lens_versions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.lens_versions TO anon;
GRANT ALL ON TABLE public.lens_versions TO authenticated;
GRANT ALL ON TABLE public.lens_versions TO service_role;


--
-- Name: TABLE lenses; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.lenses TO anon;
GRANT ALL ON TABLE public.lenses TO authenticated;
GRANT ALL ON TABLE public.lenses TO service_role;


--
-- Name: TABLE news; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.news TO anon;
GRANT ALL ON TABLE public.news TO authenticated;
GRANT ALL ON TABLE public.news TO service_role;


--
-- Name: TABLE notifications; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.notifications TO anon;
GRANT ALL ON TABLE public.notifications TO authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;


--
-- Name: TABLE podcast_episode_articles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.podcast_episode_articles TO anon;
GRANT ALL ON TABLE public.podcast_episode_articles TO authenticated;
GRANT ALL ON TABLE public.podcast_episode_articles TO service_role;


--
-- Name: TABLE podcast_episodes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.podcast_episodes TO anon;
GRANT ALL ON TABLE public.podcast_episodes TO authenticated;
GRANT ALL ON TABLE public.podcast_episodes TO service_role;


--
-- Name: TABLE presenter_backgrounds; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.presenter_backgrounds TO anon;
GRANT ALL ON TABLE public.presenter_backgrounds TO authenticated;
GRANT ALL ON TABLE public.presenter_backgrounds TO service_role;


--
-- Name: TABLE presenter_composites; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.presenter_composites TO anon;
GRANT ALL ON TABLE public.presenter_composites TO authenticated;
GRANT ALL ON TABLE public.presenter_composites TO service_role;


--
-- Name: TABLE presenters; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.presenters TO anon;
GRANT ALL ON TABLE public.presenters TO authenticated;
GRANT ALL ON TABLE public.presenters TO service_role;


--
-- Name: TABLE prompt_versions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.prompt_versions TO anon;
GRANT ALL ON TABLE public.prompt_versions TO authenticated;
GRANT ALL ON TABLE public.prompt_versions TO service_role;


--
-- Name: TABLE publishers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.publishers TO anon;
GRANT ALL ON TABLE public.publishers TO authenticated;
GRANT ALL ON TABLE public.publishers TO service_role;


--
-- Name: TABLE rag_query_logs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.rag_query_logs TO anon;
GRANT ALL ON TABLE public.rag_query_logs TO authenticated;
GRANT ALL ON TABLE public.rag_query_logs TO service_role;


--
-- Name: TABLE runs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.runs TO anon;
GRANT ALL ON TABLE public.runs TO authenticated;
GRANT ALL ON TABLE public.runs TO service_role;


--
-- Name: TABLE saved_articles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.saved_articles TO anon;
GRANT ALL ON TABLE public.saved_articles TO authenticated;
GRANT ALL ON TABLE public.saved_articles TO service_role;


--
-- Name: TABLE social_connections; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.social_connections TO anon;
GRANT ALL ON TABLE public.social_connections TO authenticated;
GRANT ALL ON TABLE public.social_connections TO service_role;


--
-- Name: TABLE story_episodes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.story_episodes TO anon;
GRANT ALL ON TABLE public.story_episodes TO authenticated;
GRANT ALL ON TABLE public.story_episodes TO service_role;


--
-- Name: TABLE story_projects; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.story_projects TO anon;
GRANT ALL ON TABLE public.story_projects TO authenticated;
GRANT ALL ON TABLE public.story_projects TO service_role;


--
-- Name: TABLE story_reference_assets; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.story_reference_assets TO anon;
GRANT ALL ON TABLE public.story_reference_assets TO authenticated;
GRANT ALL ON TABLE public.story_reference_assets TO service_role;


--
-- Name: TABLE story_scenes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.story_scenes TO anon;
GRANT ALL ON TABLE public.story_scenes TO authenticated;
GRANT ALL ON TABLE public.story_scenes TO service_role;


--
-- Name: TABLE story_shot_references; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.story_shot_references TO anon;
GRANT ALL ON TABLE public.story_shot_references TO authenticated;
GRANT ALL ON TABLE public.story_shot_references TO service_role;


--
-- Name: TABLE story_shots; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.story_shots TO anon;
GRANT ALL ON TABLE public.story_shots TO authenticated;
GRANT ALL ON TABLE public.story_shots TO service_role;


--
-- Name: TABLE system_template_layers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.system_template_layers TO anon;
GRANT ALL ON TABLE public.system_template_layers TO authenticated;
GRANT ALL ON TABLE public.system_template_layers TO service_role;


--
-- Name: TABLE system_templates; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.system_templates TO anon;
GRANT ALL ON TABLE public.system_templates TO authenticated;
GRANT ALL ON TABLE public.system_templates TO service_role;


--
-- Name: TABLE templates; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.templates TO anon;
GRANT ALL ON TABLE public.templates TO authenticated;
GRANT ALL ON TABLE public.templates TO service_role;


--
-- Name: TABLE tts_voices; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.tts_voices TO anon;
GRANT ALL ON TABLE public.tts_voices TO authenticated;
GRANT ALL ON TABLE public.tts_voices TO service_role;


--
-- Name: TABLE ugc_reels; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ugc_reels TO anon;
GRANT ALL ON TABLE public.ugc_reels TO authenticated;
GRANT ALL ON TABLE public.ugc_reels TO service_role;


--
-- Name: TABLE user_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.user_preferences TO anon;
GRANT ALL ON TABLE public.user_preferences TO authenticated;
GRANT ALL ON TABLE public.user_preferences TO service_role;


--
-- Name: TABLE user_templates; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.user_templates TO anon;
GRANT ALL ON TABLE public.user_templates TO authenticated;
GRANT ALL ON TABLE public.user_templates TO service_role;


--
-- Name: TABLE vid_skill_brand_pack_audit; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.vid_skill_brand_pack_audit TO anon;
GRANT ALL ON TABLE public.vid_skill_brand_pack_audit TO authenticated;
GRANT ALL ON TABLE public.vid_skill_brand_pack_audit TO service_role;


--
-- Name: SEQUENCE vid_skill_brand_pack_audit_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.vid_skill_brand_pack_audit_id_seq TO anon;
GRANT ALL ON SEQUENCE public.vid_skill_brand_pack_audit_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.vid_skill_brand_pack_audit_id_seq TO service_role;


--
-- Name: TABLE video_ae_snapshots; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_ae_snapshots TO anon;
GRANT ALL ON TABLE public.video_ae_snapshots TO authenticated;
GRANT ALL ON TABLE public.video_ae_snapshots TO service_role;


--
-- Name: TABLE video_checkpoint_decisions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_checkpoint_decisions TO anon;
GRANT ALL ON TABLE public.video_checkpoint_decisions TO authenticated;
GRANT ALL ON TABLE public.video_checkpoint_decisions TO service_role;


--
-- Name: TABLE video_engagement; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_engagement TO anon;
GRANT ALL ON TABLE public.video_engagement TO authenticated;
GRANT ALL ON TABLE public.video_engagement TO service_role;


--
-- Name: TABLE video_overlay_templates; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_overlay_templates TO anon;
GRANT ALL ON TABLE public.video_overlay_templates TO authenticated;
GRANT ALL ON TABLE public.video_overlay_templates TO service_role;


--
-- Name: TABLE video_post_pipeline_edits; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_post_pipeline_edits TO anon;
GRANT ALL ON TABLE public.video_post_pipeline_edits TO authenticated;
GRANT ALL ON TABLE public.video_post_pipeline_edits TO service_role;


--
-- Name: TABLE video_session_feedback; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_session_feedback TO anon;
GRANT ALL ON TABLE public.video_session_feedback TO authenticated;
GRANT ALL ON TABLE public.video_session_feedback TO service_role;


--
-- Name: TABLE video_templates; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_templates TO anon;
GRANT ALL ON TABLE public.video_templates TO authenticated;
GRANT ALL ON TABLE public.video_templates TO service_role;


--
-- Name: TABLE video_types; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_types TO anon;
GRANT ALL ON TABLE public.video_types TO authenticated;
GRANT ALL ON TABLE public.video_types TO service_role;


--
-- Name: TABLE video_voices; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_voices TO anon;
GRANT ALL ON TABLE public.video_voices TO authenticated;
GRANT ALL ON TABLE public.video_voices TO service_role;


--
-- Name: TABLE videos; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.videos TO anon;
GRANT ALL ON TABLE public.videos TO authenticated;
GRANT ALL ON TABLE public.videos TO service_role;


--
-- Name: TABLE voice_samples; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.voice_samples TO anon;
GRANT ALL ON TABLE public.voice_samples TO authenticated;
GRANT ALL ON TABLE public.voice_samples TO service_role;


--
-- Name: TABLE workspace_content_stats; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.workspace_content_stats TO anon;
GRANT ALL ON TABLE public.workspace_content_stats TO authenticated;
GRANT ALL ON TABLE public.workspace_content_stats TO service_role;


--
-- Name: TABLE workspace_cost_ledger; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.workspace_cost_ledger TO authenticated;
GRANT ALL ON TABLE public.workspace_cost_ledger TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--

\unrestrict D2MH53rSub3SNzgfVrxW7C6DMosFJ2nCV4iJQbc0G2cL6LaRQr3o3T5lEDmzEFm

