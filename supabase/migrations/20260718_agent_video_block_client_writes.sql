-- Agent-native video (Phase 1b) — protect the server-managed `runs.storyboard` render state.
--
-- PENDING PROD APPLICATION — operator-applied per repo convention (hand-run in the SQL Editor with
-- explicit go-ahead; never via MCP auto-apply). Update the header to "APPLIED TO PROD <date>" once it
-- lands, and re-verify BOTH WAYS (see the DO-block probes at the foot of this file).
--
-- WHY THIS EXISTS: `runs.storyboard.sections[i]` now carries billing-sensitive render state
-- (`render_status`, `generation_id`, `clip_url`, `narration_url`) that the render pipeline trusts as the
-- charge-once guard — `needsSubmit()` skips a scene once it has a `generation_id`, and
-- `reconcileAgentVideoScenes` only corrects sections that HAVE one. But `runs` has no BEFORE UPDATE
-- guard and its RLS policy `runs_update_own` is a bare `auth.uid() = publisher_id` with no WITH CHECK,
-- so the owning publisher could PATCH `runs.storyboard` directly via PostgREST — bypassing every route —
-- to forge a scene as `render_status='completed'` with an arbitrary `clip_url` (no `generation_id`),
-- which the reconcile pass never overwrites. That fabricates a "finished" scene nothing paid for or
-- rendered and feeds an attacker-chosen URL into the U7 stitch worker. This is the exact class the
-- `story_studio_block_client_writes` trigger already closes for the story_* tables (CLAUDE.md).
--
-- SCOPE: `runs.storyboard` ONLY. Every legitimate writer of that column is service-role
-- (createStoryboardFeedItem, the /scene, /reorder, /approve-render routes, render-scenes, the drain
-- cron), so blocking non-service-role writes to it breaks nothing. It is a NEW column with no other
-- pipeline touching it. We deliberately do NOT guard content_outputs.review_status/video_status here:
-- those columns are written by the user's RLS client across the WHOLE content pipeline (the generic feed
-- Approve/Reject, the wizard), so a blanket guard there would raise 42501 on existing flows — "re-derive
-- verb scope per table, never copy the shape" (CLAUDE.md). Hardening those pre-existing columns is a
-- separate, wider pass. This trigger is BEFORE UPDATE only (INSERT sets storyboard at creation, service
-- role) and fires solely when `storyboard` actually changes, so ordinary `runs` updates are unaffected.

CREATE OR REPLACE FUNCTION public.agent_video_block_client_writes()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF NEW.storyboard IS DISTINCT FROM OLD.storyboard THEN
      RAISE EXCEPTION 'runs.storyboard is server-managed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- CREATE OR REPLACE re-runs ALTER DEFAULT PRIVILEGES implicitly; re-assert the lock-down every time.
REVOKE ALL ON FUNCTION public.agent_video_block_client_writes() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.agent_video_block_client_writes() FROM anon;
REVOKE ALL ON FUNCTION public.agent_video_block_client_writes() FROM authenticated;
GRANT ALL ON FUNCTION public.agent_video_block_client_writes() TO service_role;

DROP TRIGGER IF EXISTS runs_storyboard_protect ON public.runs;
CREATE TRIGGER runs_storyboard_protect BEFORE UPDATE ON public.runs
  FOR EACH ROW EXECUTE FUNCTION public.agent_video_block_client_writes();

-- ── Verify BOTH ways after applying (run in the SQL Editor; the DO block rolls back) ──
--
-- CRITICAL: set ONLY request.jwt.claims (which auth.role() reads) — do NOT also `SET ROLE
-- authenticated`. SET ROLE re-enables RLS on the session, and with no `sub` claim auth.uid() is
-- NULL, so runs_update_own (auth.uid() = publisher_id) filters the target row to ZERO. A BEFORE
-- UPDATE trigger never fires on a row the UPDATE didn't match, so a SET-ROLE probe reports the guard
-- as broken ("guard did NOT fire") on a perfectly good guard — a FALSE NEGATIVE. Keeping the owner
-- connection (no SET ROLE) bypasses RLS so the row is matched and the trigger actually runs.
-- (If you must SET ROLE, also set a `sub` claim that owns the target row so RLS admits it.)
-- See docs/solutions/database-issues/supabase-before-update-guard-verification-set-role-false-negative.md
--
--   DO $$
--   DECLARE v_id uuid; v_role text; v_blocked boolean := false; v_service_ok boolean := false;
--   BEGIN
--     SELECT id INTO v_id FROM public.runs WHERE storyboard IS NOT NULL LIMIT 1;
--
--     -- Forged client write: auth.role()='authenticated' via the claim ONLY (owner bypasses RLS).
--     PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
--     v_role := auth.role();  -- expect 'authenticated'
--     BEGIN
--       UPDATE public.runs SET storyboard = '{"sections":[{"title":"forged"}]}'::jsonb WHERE id = v_id;
--     EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;  -- expect: fires (42501)
--     END;
--
--     -- Service-role path: no claims -> auth.role() NULL -> guard passes -> write must succeed.
--     PERFORM set_config('request.jwt.claims', '', true);
--     BEGIN
--       UPDATE public.runs SET storyboard = '{"sections":[{"title":"service"}]}'::jsonb WHERE id = v_id;
--       v_service_ok := true;
--     EXCEPTION WHEN insufficient_privilege THEN v_service_ok := false;
--     END;
--
--     -- Expect: auth_role=authenticated forged_blocked=t service_write_ok=t
--     RAISE EXCEPTION 'PROBE(rolled back) auth_role=% forged_blocked=% service_write_ok=%', v_role, v_blocked, v_service_ok;
--   END $$;
