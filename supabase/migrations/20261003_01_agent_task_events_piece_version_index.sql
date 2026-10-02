-- ENG-1002 — find the chat that made the version of a piece on screen.
--
-- A chat change that makes a new version of a piece (add or redo slides, ENG-976; the no-photo
-- choice, ENG-917) writes one `piece_version_made` task event carrying the new `variantId`. The piece
-- screen looks that event up by the selected version's id to link back to the chat that made it
-- (`src/lib/content/piece-chat-link.ts`).
--
-- agent_task_events has no index that serves that lookup (its only index is (task_id, event_key)),
-- so without this every opened piece — and the piece screen polls while a carousel renders — scans
-- the whole table. Partial on the one event type, so it holds only those rows: empty on the day it
-- is applied, and a handful per day after.
--
-- Index only: no data changes, nothing to backfill. Plain CREATE INDEX (not CONCURRENTLY) so it can
-- run inside a migration transaction; the partial predicate matches no existing row, so the build
-- is a single quick scan.

create index if not exists agent_task_events_piece_version_variant_idx
  on public.agent_task_events ((metadata ->> 'variantId'))
  where event_type = 'piece_version_made';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT indexdef FROM pg_indexes
--    WHERE schemaname = 'public' AND indexname = 'agent_task_events_piece_version_variant_idx';
--   -- expected: CREATE INDEX ... USING btree (((metadata ->> 'variantId'::text))) WHERE (event_type = 'piece_version_made'::text)
--   SELECT count(*) FROM public.agent_task_events WHERE event_type = 'piece_version_made';
--   -- expected: 0 on the day it is applied
