-- Block client (PostgREST) re-anchoring of a run to another workspace, and forging its metadata.
--
-- APPLIED TO PROD 2026-07-23 (via MCP against project cfsktcwxalknmohpuocg, with the both-ways
-- probe below run green). Graduated into the migrations tree by this file so fresh-replay + new
-- environments get the guard.
--
-- WHY THIS EXISTS: the native-graphic render context (`loadNativeGraphicContext` in
-- render-native-graphic.ts, `generateContentForRun` in automation/pipeline.ts) rebuilds from the
-- run by `runId` and trusts `runs.client_workspace_id` as the TENANT ANCHOR — it drives which
-- brand kit is loaded and signed, and it is the workspace the ad-hoc reference paths in
-- `runs.metadata.ad_hoc_references` are re-validated against. But `runs` RLS `runs_update_own` is
-- a bare `auth.uid() = publisher_id` with NO WITH CHECK, so the owning publisher can PATCH their
-- OWN run's `client_workspace_id` (and `metadata`) directly via PostgREST — bypassing every route.
-- The attack (surfaced in the PR #425 review): generate a carousel in your own workspace (run R,
-- content_output CO with CO.client_workspace_id = yours), then PATCH R.client_workspace_id = VICTIM
-- and R.metadata.ad_hoc_references = [a VICTIM-prefixed object path], then POST regenerate-slide on
-- CO. Route authz passes on CO's workspace, but the render loads the VICTIM's private brand kit and
-- signs the forged victim object into a slide saved onto your own readable content_output — a
-- cross-tenant read of another client's unreleased brand imagery.
--
-- The PR #425 review closed the reachable path in CODE two ways: (1) `sanitizeAdHocReferencePaths`
-- re-validates every persisted ref against the run's own workspace, and (2) regenerate-slide now
-- pins `loadNativeGraphicContext(expectedWorkspaceId = content_outputs.client_workspace_id)` so a
-- run whose client_workspace_id was tampered to diverge is refused. This trigger closes the FORGERY
-- ITSELF at the durable boundary — the DB — so the anchor can never be re-pointed by a client
-- regardless of which route reads it next.
--
-- SCOPE: `client_workspace_id` + `metadata` on `public.runs`. Every legitimate writer of either is
-- service-role — `prepareRun` sets both at INSERT (service client), and `stitch.ts` is the only
-- post-INSERT writer of `metadata` (also service client). No authenticated `.update()` touches
-- either column (verified across the tree). BEFORE UPDATE only, and each check fires solely when
-- that column ACTUALLY changes, so ordinary run updates (status, storyboard, selected_angle_index)
-- are untouched. INSERT is unaffected (a run is created by service-role prepareRun).
--
-- INDEPENDENT of `runs_storyboard_protect` / `agent_video_block_client_writes` (20260718): its own
-- function + trigger, created from scratch, so this guard is correct no matter that migration's
-- application state or position in the replay tree. Two BEFORE UPDATE triggers on `runs` coexist
-- (both fire; each guards its own columns). Same `auth.role()` predicate as 20260718 — proven in
-- prod to pass service-role and NULL (direct/migration) connections while blocking authenticated.

CREATE OR REPLACE FUNCTION public.runs_block_workspace_reanchor()
RETURNS TRIGGER AS $$
BEGIN
  -- service_role (server) and NULL (direct psql / migration) bypass; authenticated/anon are gated.
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF NEW.client_workspace_id IS DISTINCT FROM OLD.client_workspace_id THEN
      RAISE EXCEPTION 'runs.client_workspace_id is server-managed' USING ERRCODE = '42501';
    END IF;
    IF NEW.metadata IS DISTINCT FROM OLD.metadata THEN
      RAISE EXCEPTION 'runs.metadata is server-managed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- CREATE OR REPLACE re-runs ALTER DEFAULT PRIVILEGES implicitly; re-assert the lock-down every time.
REVOKE ALL ON FUNCTION public.runs_block_workspace_reanchor() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.runs_block_workspace_reanchor() FROM anon;
REVOKE ALL ON FUNCTION public.runs_block_workspace_reanchor() FROM authenticated;
GRANT ALL ON FUNCTION public.runs_block_workspace_reanchor() TO service_role;

DROP TRIGGER IF EXISTS runs_workspace_anchor_protect ON public.runs;
CREATE TRIGGER runs_workspace_anchor_protect BEFORE UPDATE ON public.runs
  FOR EACH ROW EXECUTE FUNCTION public.runs_block_workspace_reanchor();

-- ── Verify BOTH ways after applying (run in the SQL Editor / MCP; the DO block rolls back) ──
--
-- CRITICAL: set ONLY request.jwt.claims (which auth.role() reads) — do NOT also `SET ROLE
-- authenticated`. SET ROLE re-enables RLS with a NULL auth.uid(), so runs_update_own filters the
-- target row to ZERO and the BEFORE UPDATE trigger never fires on an unmatched row — a FALSE
-- NEGATIVE ("guard did not fire") on a perfectly good guard. Keeping the owner connection bypasses
-- RLS so the row is matched and the trigger actually runs.
-- See docs/solutions/database-issues/supabase-before-update-guard-verification-set-role-false-negative.md
--
--   DO $$
--   DECLARE v_id uuid; v_role text;
--           v_ws_blocked boolean := false; v_meta_blocked boolean := false; v_service_ok boolean := false;
--   BEGIN
--     SELECT id INTO v_id FROM public.runs WHERE client_workspace_id IS NOT NULL LIMIT 1;
--
--     PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
--     v_role := auth.role();  -- expect 'authenticated'
--     -- forged re-anchor: the guard RAISEs 42501 BEFORE any FK check, so a throwaway UUID is fine.
--     BEGIN
--       UPDATE public.runs SET client_workspace_id = gen_random_uuid() WHERE id = v_id;
--     EXCEPTION WHEN insufficient_privilege THEN v_ws_blocked := true;  -- expect: fires
--     END;
--     BEGIN
--       UPDATE public.runs SET metadata = '{"ad_hoc_references":["forged"]}'::jsonb WHERE id = v_id;
--     EXCEPTION WHEN insufficient_privilege THEN v_meta_blocked := true;  -- expect: fires
--     END;
--
--     -- Service-role path (no claims -> auth.role() NULL): the real stitch.ts metadata write.
--     PERFORM set_config('request.jwt.claims', '', true);
--     BEGIN
--       UPDATE public.runs SET metadata = '{"__probe":true}'::jsonb WHERE id = v_id;
--       v_service_ok := true;
--     EXCEPTION WHEN insufficient_privilege THEN v_service_ok := false;
--     END;
--
--     -- Expect: auth_role=authenticated ws_blocked=t meta_blocked=t service_write_ok=t
--     RAISE EXCEPTION 'PROBE(rolled back) auth_role=% ws_blocked=% meta_blocked=% service_write_ok=%',
--       v_role, v_ws_blocked, v_meta_blocked, v_service_ok;
--   END $$;
