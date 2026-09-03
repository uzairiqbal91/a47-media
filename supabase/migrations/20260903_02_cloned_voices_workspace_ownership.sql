-- ENG-481 PR 2 — a client's cloned voice belongs to the CLIENT'S WORKSPACE, not to the staffer
-- who happened to make it.
--
-- APPLIED: staging (tizwxetsanhgrwuzldim) and PRODUCTION (cfsktcwxalknmohpuocg), both 2026-09-03.
-- Additive and nullable, so the currently deployed code kept working after it was applied and a
-- revert of the code leaves nothing broken.
--
-- Both environments after the apply: column uuid NULL, index present, confdeltype = 'n'
-- (SET NULL), and every existing row untouched — 3 clones on staging, 8 on production, all with
-- client_workspace_id NULL and credits_charged intact. The FK probe below was run and rolled back
-- on EACH: the clone survived the workspace delete with its workspace link released to NULL and
-- publisher_id and credits_charged intact, and both databases were byte-identical afterwards
-- (staging 19 workspaces, production 47).
--
-- ─── The problem ───
--
-- `cloned_voices` is keyed to `publisher_id` alone, and every read fences on
-- `publisher_id = <the caller>`. Cloning was only ever offered on the consumer AI Voice page, so
-- that was coherent: your voices were yours. ENG-481 moves cloning into a CLIENT's Brand Setup,
-- where the thing being cloned is the client's own voice and the person clicking is whichever
-- staff member happens to be on the call. Under publisher-only ownership, the clone Ken records
-- during onboarding cannot be linked, replaced or even seen by Amna in the same workspace, and it
-- follows Ken out of the company.
--
-- ─── Two owners, deliberately ───
--
-- `publisher_id` stays and keeps meaning "who created this, and whose credits paid for it" — the
-- billing ledger, the refund path and every existing consumer read are keyed on it and are
-- untouched. `client_workspace_id` is NEW and means "whose voice this is". A consumer clone made
-- on the AI Voice page has no workspace and reads exactly as it does today.
--
-- ON DELETE SET NULL rather than CASCADE: a deleted workspace must not destroy a voice whose
-- creation someone was charged for, and whose billing rows would then point at nothing. The clone
-- falls back to its creator, which is the state every existing row is already in.

BEGIN;

ALTER TABLE public.cloned_voices
  ADD COLUMN IF NOT EXISTS client_workspace_id uuid
  REFERENCES public.client_workspaces(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.cloned_voices.client_workspace_id IS
  'ENG-481: the workspace whose voice this is. NULL for a consumer clone made on the AI Voice page. '
  'publisher_id remains the creator and the payer.';

-- The Sound screen lists a workspace's clones on every render; without this it is a sequential
-- scan of every clone in the system.
CREATE INDEX IF NOT EXISTS cloned_voices_client_workspace_id_idx
  ON public.cloned_voices (client_workspace_id)
  WHERE client_workspace_id IS NOT NULL;

COMMIT;

-- ─── Verify (staging, then prod, after hand-apply) ───
-- 1. The column and its index exist, and the column is nullable:
--      SELECT column_name, is_nullable FROM information_schema.columns
--       WHERE table_name = 'cloned_voices' AND column_name = 'client_workspace_id';
--      -> client_workspace_id | YES
--      SELECT indexname FROM pg_indexes
--       WHERE tablename = 'cloned_voices' AND indexname = 'cloned_voices_client_workspace_id_idx';
--
-- 2. Every existing row is untouched (a consumer clone owns no workspace):
--      SELECT count(*) AS total, count(client_workspace_id) AS with_workspace FROM cloned_voices;
--      -> with_workspace = 0 immediately after applying
--
-- 3. The FK releases rather than destroys (ALWAYS-ROLLED-BACK):
--      BEGIN;
--      UPDATE cloned_voices SET client_workspace_id = '<a workspace id>' WHERE id = '<a clone id>';
--      DELETE FROM client_workspaces WHERE id = '<that workspace id>';
--      SELECT id, publisher_id, client_workspace_id FROM cloned_voices WHERE id = '<that clone id>';
--      -- the row survives with client_workspace_id NULL and publisher_id intact
--      ROLLBACK;
