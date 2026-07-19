-- =============================================================
-- Enable Realtime on public.credits so the browser can subscribe
-- to postgres_changes on the user's own row.
--
-- REPLICA IDENTITY DEFAULT is sufficient — Supabase delivers the
-- full payload.new on UPDATE events; only payload.old is truncated
-- to the primary key, which this feature doesn't use.
--
-- RLS on public.credits (existing policy "Users can view own credits",
-- publisher_id = auth.uid()) is what restricts event delivery to the
-- row owner. Do NOT relax that policy.
--
-- Rollback:
--   ALTER PUBLICATION supabase_realtime DROP TABLE public.credits;
-- =============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'credits'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.credits;
  END IF;
END$$;

COMMENT ON TABLE public.credits IS
  'Realtime-published via supabase_realtime. Every column of the new row is shipped to the owning browser session on UPDATE (RLS-filtered to auth.uid() = publisher_id). Do NOT add columns containing sensitive data (e.g. stripe_customer_id, admin_note, fraud_flag) without first dropping this table from the publication.';
