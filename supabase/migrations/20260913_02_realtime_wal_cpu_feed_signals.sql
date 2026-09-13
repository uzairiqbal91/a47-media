-- ENG-619 (parent ENG-618) — cut Realtime WAL CPU from content_outputs UPDATE churn.
--
-- Diagnosis on green-dog (cfsktcwxalknmohpuocg): Realtime WAL readers are the #1 CPU consumer.
-- `content_outputs` is in `supabase_realtime`, so every UPDATE (video_progress, stitch_heartbeat,
-- graphics settlement, review, sweeps) is decoded and RLS-evaluated even though the browser only
-- subscribes to INSERT (WorkspaceProvider, #348).
--
-- Fix:
--   1. Tiny `content_output_feed_signals` row written ON INSERT only (trigger).
--   2. Publish THAT table instead of `content_outputs`.
--
-- Leave `credits` / `notifications` as full-table publication members. Supabase Realtime
-- documents column filtering via the client `select` option, not Postgres publication column
-- lists — narrowing the publication could drop `payload.new.balance` for CreditBalanceProvider.
--
-- Clients still get live feed bumps; they never needed the large `content` jsonb on the wire.
--
-- OPERATOR-APPLIED (publication change — same class as 20260720_enable_content_outputs_realtime).
-- Harness/CI: gated on `pg_publication` existence so fresh-replay no-ops safely.
--
-- Rollback:
--   ALTER PUBLICATION supabase_realtime DROP TABLE public.content_output_feed_signals;
--   ALTER PUBLICATION supabase_realtime ADD TABLE public.content_outputs;
--   DROP TRIGGER IF EXISTS content_outputs_feed_signal ON public.content_outputs;
--   DROP FUNCTION IF EXISTS public.tg_content_outputs_feed_signal();
--   DROP TABLE IF EXISTS public.content_output_feed_signals;
-- =============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.content_output_feed_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_output_id uuid NOT NULL REFERENCES public.content_outputs(id) ON DELETE CASCADE,
  -- Denormalised so Realtime can filter + RLS without joining content_outputs (and without
  -- shipping that table's jsonb through the publication).
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES public.runs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS content_output_feed_signals_workspace_created_idx
  ON public.content_output_feed_signals (client_workspace_id, created_at DESC);

COMMENT ON TABLE public.content_output_feed_signals IS
  'ENG-619: Realtime INSERT beacon for workspace feeds. Written only by tg_content_outputs_feed_signal on content_outputs INSERT. Published via supabase_realtime instead of content_outputs so UPDATE churn (video_progress, stitch_heartbeat, settlement) does not feed the WAL reader. Payload is id/workspace/run only — never content jsonb.';

-- Append-only beacon: browsers SELECT (Realtime RLS); writers are the trigger under the
-- inserting role (service_role for agent/cron paths). No authenticated writes.
ALTER TABLE public.content_output_feed_signals ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.content_output_feed_signals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.content_output_feed_signals TO authenticated;
GRANT ALL ON TABLE public.content_output_feed_signals TO service_role;

DROP POLICY IF EXISTS content_output_feed_signals_select ON public.content_output_feed_signals;
CREATE POLICY content_output_feed_signals_select
  ON public.content_output_feed_signals
  FOR SELECT
  TO authenticated
  USING (
    -- Mirror content_outputs_select_own (ENG-40) so staff co-viewers still receive live bumps.
    run_id IN (
      SELECT runs.id FROM public.runs
      WHERE runs.publisher_id = (SELECT auth.uid())
    )
    OR public.is_staff((SELECT auth.uid()))
    OR client_workspace_id IN (
      SELECT client_workspaces.id FROM public.client_workspaces
      WHERE client_workspaces.created_by = (SELECT auth.uid())
    )
  );

-- SECURITY DEFINER: content_outputs INSERTs arrive as service_role (and occasionally as the
-- owning authenticated user). The function must be able to INSERT the beacon regardless, and
-- must not widen what callers can read — it only writes the NEW row's own keys.
CREATE OR REPLACE FUNCTION public.tg_content_outputs_feed_signal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Workspace feeds filter on client_workspace_id; skip orphan/legacy rows with no workspace.
  IF NEW.client_workspace_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.content_output_feed_signals (
    content_output_id,
    client_workspace_id,
    run_id
  ) VALUES (
    NEW.id,
    NEW.client_workspace_id,
    NEW.run_id
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_content_outputs_feed_signal() FROM PUBLIC, anon, authenticated;
-- Trigger functions are invoked by the table owner / inserting role; GRANT EXECUTE is not how
-- AFTER INSERT fires, but keep service_role able to call it in diagnostics.
GRANT EXECUTE ON FUNCTION public.tg_content_outputs_feed_signal() TO service_role;

DROP TRIGGER IF EXISTS content_outputs_feed_signal ON public.content_outputs;
CREATE TRIGGER content_outputs_feed_signal
  AFTER INSERT ON public.content_outputs
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_content_outputs_feed_signal();

-- Publication membership — only when supabase_realtime exists (prod/staging, not public-only harness).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RETURN;
  END IF;

  -- Swap: stop publishing content_outputs (UPDATE firehose); publish the INSERT-only beacon.
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'content_outputs'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.content_outputs;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'content_output_feed_signals'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.content_output_feed_signals;
  END IF;
END$$;

COMMENT ON TABLE public.content_outputs IS
  'ENG-619: NOT in supabase_realtime. Live feed bumps use content_output_feed_signals (INSERT beacon). Do not re-add this table to the publication — UPDATE churn (video_progress, stitch_heartbeat, settlement) is the #1 Realtime WAL CPU consumer on green-dog.';

COMMIT;
