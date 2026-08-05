-- U9b (R35) · The client-confirmation record on a Master Lens version, and the guard that owns it.
--
-- NOT APPLIED. Hand-run **BEFORE** the U9b code deploy, and verify by reading production directly
-- rather than trusting the apply's output:
--
--   set -a; . ./.env.local; set +a
--   /opt/homebrew/opt/postgresql@17/bin/psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" \
--     -f supabase/migrations/20260806_lens_client_confirmation_columns.sql
--
-- ─── Why BEFORE, not after (corrected in review) ───
--
-- This file originally said "AFTER the U9b code deploy". That is backwards, and it contradicts the
-- plan it implements: `docs/plans/2026-08-05-002-u9-unlock-gate-reviewed-plan.md` step 1 of the U9b
-- deploy sequence reads "Hand-run … against production **before** deploying U9b's code (the code
-- writes columns that must exist)", with "Merge U9b → deploy" as step 4.
--
-- Running it after opens a window in which the shipped code reads and writes five columns that do
-- not exist: `loadClientConfirmation` raises on every onboarding page load (caught, but it costs an
-- ops alert and hides any real confirmation), and `recordClientConfirmation` 500s on every attempt,
-- so the operator is shown a working affordance that cannot work.
--
-- Applying first costs nothing, because this file is INERT against the currently-deployed code:
--   * all five columns are nullable with no default, so every existing INSERT keeps working;
--   * the guard's new arms name only columns this file itself creates, so no existing write can
--     trip them; and
--   * all application writers to `lens_versions` run as `service_role`, which the guard's outer
--     `auth.role()` condition skips entirely.
-- So the migration is safe to land ahead of the code, and doing so removes the broken window.
--
-- ─── What R35 is, and what it is NOT ───
--
-- An operator records that the CLIENT confirmed the Master Lens sounds like them: who confirmed,
-- when, and against which version. It is displayed and it NEVER gates. Promotion and the workspace
-- unlock are untouched by it (KD14) — making the client's confirmation block go-live would reverse
-- KD11, and the whole point is that onboarding keeps one finish line while the Voice Fidelity Sample
-- keeps the purpose it was built for.
--
-- Version binding is free and deliberate: the record lives ON the version row, so "which version was
-- confirmed" is not a foreign key that could drift — it is the row's own identity. `master-lens-saver`
-- carries forward only `is_definitive` when it inserts a new version, so an edit after a confirmation
-- produces a NEW row with these columns NULL, and the confirmation stays visibly bound to the version
-- that was actually confirmed. That is the required behaviour, obtained by doing nothing.
--
-- ─── Why this file must rewrite U1's guard (the whole reason it is not just an ALTER TABLE) ───
--
-- `lens_versions` carries a blanket GRANT to anon/authenticated, and `lens_versions_update_own` has a
-- USING clause with NO WITH CHECK (see 20260805_lens_definitive_guard_and_uniqueness.sql). So every
-- column on this table is client-writable unless a trigger names it. These five are server-stamped
-- attribution — an unguarded `client_confirmed_by_name` is a field any token-bearing owner can write
-- to claim their client signed off, and `client_confirmation_recorded_by` is the same forgery in
-- audit form (sec-new-01).
--
-- `CREATE OR REPLACE FUNCTION` replaces the ENTIRE body. The U1 arms below are reproduced verbatim,
-- comments and all, with only the new clauses added. BEFORE APPLYING, diff them:
--
--   git show 20260805_lens_definitive_guard_and_uniqueness.sql | sed -n '/^BEGIN$/,/^END;$/p'
--
-- A silent divergence here does not fail loudly — it re-opens R16/R30 while this file reports
-- success.
--
-- ─── The two arms differ, and the difference is the point ───
--
-- INSERT uses `IS NOT NULL`: the columns are nullable with no default, so a fresh row that omits
-- them (or writes NULL) has claimed nothing and must pass. This is NOT the sibling's `IS TRUE` —
-- these are not booleans — and it is NOT `IS DISTINCT FROM NULL`, which would say the same thing
-- less legibly.
--
-- UPDATE pins BOTH directions with `IS DISTINCT FROM`. Writing a confirmation is forgery; CLEARING
-- one is erasure of a record someone relies on. A guard that only refused writes would let an owner
-- delete an inconvenient confirmation, which is the same defect wearing the opposite sign.
--
-- ─── Rollback: ONE transaction, not two steps (corrected in review) ───
--
-- The original note said "restore U1's guard first, then drop the columns", and disclosed only the
-- reversed-order hazard (a guard referencing dropped columns makes every write to lens_versions
-- raise). That hazard is real, but the prescribed order has its own, and it was undisclosed:
-- U1's restored body names NONE of the five columns, so between step 1 and step 2 the columns still
-- exist and nothing guards them. Given the blanket grant to anon/authenticated and the WITH
-- CHECK-less UPDATE policy described above, that window is exactly the forgery hole this migration
-- was written to close — reopened by the rollback, for as long as the operator takes to run the
-- second command.
--
-- Both orders are unsafe **as two separate psql invocations**. Run this instead: the guard restore
-- and the column drop share one transaction, and the ACCESS EXCLUSIVE lock the DDL takes is held
-- until COMMIT, so no session can write the unguarded columns at any point.
--
--   BEGIN;
--     -- 1. U1's guard body, verbatim and UNMODIFIED, from
--     --    20260805_lens_definitive_guard_and_uniqueness.sql. Paste it here rather than \i-ing that
--     --    file: \i cannot run inside this transaction block from a -f script.
--     CREATE OR REPLACE FUNCTION public.lens_versions_block_client_definitive_writes() ... ;
--     DROP TRIGGER IF EXISTS lens_versions_block_client_definitive_writes_trg ON public.lens_versions;
--     CREATE TRIGGER lens_versions_block_client_definitive_writes_trg
--       BEFORE INSERT OR UPDATE ON public.lens_versions
--       FOR EACH ROW EXECUTE FUNCTION public.lens_versions_block_client_definitive_writes();
--     REVOKE ALL ON FUNCTION public.lens_versions_block_client_definitive_writes() FROM PUBLIC, anon, authenticated;
--     GRANT EXECUTE ON FUNCTION public.lens_versions_block_client_definitive_writes() TO service_role;
--
--     -- 2. Only now drop the columns. The FK goes with client_confirmation_recorded_by.
--     ALTER TABLE public.lens_versions
--       DROP COLUMN IF EXISTS client_confirmed_at,
--       DROP COLUMN IF EXISTS client_confirmed_by_name,
--       DROP COLUMN IF EXISTS client_confirmation_recorded_by,
--       DROP COLUMN IF EXISTS client_confirmation_recorded_by_name,
--       DROP COLUMN IF EXISTS client_confirmation_note;
--   COMMIT;
--
-- UNRECOVERABLE: the DROP destroys every confirmation recorded since the apply. If any exist and are
-- worth keeping, dump them BEFORE rolling back:
--
--   \copy (SELECT id, lens_id, version_number, client_confirmed_at, client_confirmed_by_name,
--                 client_confirmation_recorded_by, client_confirmation_recorded_by_name,
--                 client_confirmation_note
--            FROM public.lens_versions WHERE client_confirmed_at IS NOT NULL)
--     TO 'r35-confirmations-backup.csv' CSV HEADER
--
-- If the goal is only to undo a BAD GUARD (not to remove the feature), do step 1 alone and leave the
-- columns: the app keeps working and nothing is destroyed.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The columns.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.lens_versions
  -- When the CLIENT confirmed. Server-stamped at record time, labelled "recorded" in the UI rather
  -- than "confirmed at", because the operator is reporting a conversation that happened earlier —
  -- claiming to know when it happened would be an invention.
  ADD COLUMN IF NOT EXISTS client_confirmed_at timestamptz,
  -- WHO at the client confirmed. Free text: this person has no account here, and inventing a
  -- contacts table to hold a name would be the wrong shape for what an operator actually types.
  ADD COLUMN IF NOT EXISTS client_confirmed_by_name text,
  -- Which STAFF user recorded it. The audit half — never client-supplied.
  ADD COLUMN IF NOT EXISTS client_confirmation_recorded_by uuid,
  -- Denormalised at write time, mirroring editorial-guideline-approve's `approved_by_name`. There is
  -- no FK from lens_versions to publishers for this column, so a join could not resolve it; without
  -- the denormalisation the UI would render an id.
  ADD COLUMN IF NOT EXISTS client_confirmation_recorded_by_name text,
  -- What the client said, in the operator's words. Optional.
  ADD COLUMN IF NOT EXISTS client_confirmation_note text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lens_versions_client_confirmation_recorded_by_fkey'
  ) THEN
    ALTER TABLE public.lens_versions
      ADD CONSTRAINT lens_versions_client_confirmation_recorded_by_fkey
      FOREIGN KEY (client_confirmation_recorded_by)
      REFERENCES auth.users(id)
      -- SET NULL, not CASCADE: a staff member leaving must not delete the client's confirmation.
      -- The denormalised name survives, so the record stays readable.
      ON DELETE SET NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.lens_versions.client_confirmed_at IS
  'R35: when the client confirmed this version sounds like them. Display only — never gates promotion or unlock.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. U1's guard, REPRODUCED IN FULL, extended to cover the five new columns.
--    Everything between here and the trigger is verbatim from
--    20260805_lens_definitive_guard_and_uniqueness.sql except the clauses marked "U9b".
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.lens_versions_block_client_definitive_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project convention —
-- 20260512_harden_helper_functions_search_path.sql).
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      -- There is no OLD on an INSERT, so the comparison is against the value a fresh row may
      -- carry: not promoted. `is_definitive` is `boolean DEFAULT false` and NULLABLE, so the
      -- test is `IS TRUE` rather than the siblings' `IS DISTINCT FROM false` — a client that
      -- omits the column, or explicitly writes NULL, has not set the flag and must pass.
      -- `IS DISTINCT FROM false` would refuse a NULL, which is a write this guard has no
      -- business refusing.
      --
      -- `lens_type` is deliberately NOT pinned on INSERT: a fresh version may be born 'master'
      -- because being master buys nothing while `is_definitive` cannot be true. Pinning it here
      -- would refuse writes the gate does not care about.
      --
      -- CAVEAT, added after review — "buys nothing" is no longer strictly true. U3's
      -- `resolveApprovedLensVersion` keys its fallback on whether the lens carries ANY
      -- master-typed current version: one such row flips the outcome to `awaiting_promotion`,
      -- which makes `prepareRun` refuse to generate. So an owner CAN insert a master-typed
      -- `is_current` row onto their own qa/sample lens and lock that workspace out of generation.
      -- It is self-inflicted, self-scoped (RLS confines the INSERT to lenses they own) and
      -- self-reversible (`is_current` and DELETE are unguarded), so it is not the cross-tenant
      -- class this file exists to close and it is NOT fixed here. Widening the arm to also refuse
      -- `NEW.lens_type = 'master'` is a follow-up migration; all three application insert sites
      -- run as service_role, so nothing legitimate would be affected.
      IF NEW.is_definitive IS TRUE THEN
        RAISE EXCEPTION 'lens_versions.is_definitive is server-managed; promote through promote_master_to_definitive()'
          USING ERRCODE = '42501';
      END IF;

      -- U9b (R35). Nullable, no default: a fresh row that omits these has claimed nothing, so the
      -- test is `IS NOT NULL` rather than the `is_definitive` arm's `IS TRUE`. A row born carrying
      -- a confirmation is a row asserting the client signed off on a version nobody showed them.
      IF NEW.client_confirmed_at IS NOT NULL
        OR NEW.client_confirmed_by_name IS NOT NULL
        OR NEW.client_confirmation_recorded_by IS NOT NULL
        OR NEW.client_confirmation_recorded_by_name IS NOT NULL
        OR NEW.client_confirmation_note IS NOT NULL
      THEN
        RAISE EXCEPTION 'lens_versions client-confirmation columns are server-managed; record through the confirmation route'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      -- `lens_id` is pinned alongside the two gate columns. It is the same rescope one table
      -- over — move the Definitive row rather than the lens under it — and it is the one variant
      -- that survives pinning `lens_type` on both tables. Nothing in the application rewrites
      -- it: all three INSERT sites set it once (lens-persistence, master-lens-saver,
      -- sample-lens-saver) and no UPDATE site touches it.
      IF NEW.is_definitive IS DISTINCT FROM OLD.is_definitive
        OR NEW.lens_type  IS DISTINCT FROM OLD.lens_type
        OR NEW.lens_id    IS DISTINCT FROM OLD.lens_id
      THEN
        RAISE EXCEPTION 'lens_versions.is_definitive / lens_type / lens_id are server-managed'
          USING ERRCODE = '42501';
      END IF;

      -- U9b (R35). BOTH directions, via IS DISTINCT FROM. Writing a confirmation forges a client's
      -- sign-off; CLEARING one erases a record the operator relies on — the same defect with the
      -- sign flipped. A guard that only refused writes would leave the erasure open.
      IF NEW.client_confirmed_at                  IS DISTINCT FROM OLD.client_confirmed_at
        OR NEW.client_confirmed_by_name           IS DISTINCT FROM OLD.client_confirmed_by_name
        OR NEW.client_confirmation_recorded_by    IS DISTINCT FROM OLD.client_confirmation_recorded_by
        OR NEW.client_confirmation_recorded_by_name IS DISTINCT FROM OLD.client_confirmation_recorded_by_name
        OR NEW.client_confirmation_note           IS DISTINCT FROM OLD.client_confirmation_note
      THEN
        RAISE EXCEPTION 'lens_versions client-confirmation columns are server-managed'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.lens_versions_block_client_definitive_writes() IS
  'BEFORE INSERT OR UPDATE on lens_versions. Only service_role (or a claim-less ops session) may set is_definitive, move a version between lenses/types, or write the R35 client-confirmation columns. R16, R30, R35.';

-- Re-assert the trigger. `CREATE OR REPLACE FUNCTION` keeps the existing trigger bound, but
-- re-asserting is idempotent and means this file is self-sufficient if replayed alone.
DROP TRIGGER IF EXISTS lens_versions_block_client_definitive_writes_trg ON public.lens_versions;
CREATE TRIGGER lens_versions_block_client_definitive_writes_trg
  BEFORE INSERT OR UPDATE ON public.lens_versions
  FOR EACH ROW EXECUTE FUNCTION public.lens_versions_block_client_definitive_writes();

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Grant footer (sec-new-01). Idempotent; covers a signature change too.
--    Measured on PG17: replacing an EXISTING function preserves its ACL, so this is belt and
--    braces rather than a fix — but the default-privilege footgun fires on CREATE and DROP+CREATE,
--    and this file is written to be replayable into a fresh database where it IS a create.
-- ─────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.lens_versions_block_client_definitive_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lens_versions_block_client_definitive_writes() TO service_role;

COMMIT;

-- ─── Verify on production by READING it, not by trusting the apply ───
--
--   -- all five columns present and nullable
--   SELECT column_name, is_nullable, data_type FROM information_schema.columns
--    WHERE table_name='lens_versions' AND column_name LIKE 'client_conf%' ORDER BY 1;
--
--   -- the guard body carries BOTH new arms (expect 2)
--   SELECT (SELECT count(*) FROM regexp_matches(prosrc,'client-confirmation columns are server-managed','g')) AS arms
--     FROM pg_proc WHERE proname='lens_versions_block_client_definitive_writes';
--
--   -- still BEFORE INSERT OR UPDATE (tgtype bits 2|4|16)
--   SELECT pg_get_triggerdef(oid) FROM pg_trigger
--    WHERE tgname='lens_versions_block_client_definitive_writes_trg';
--
--   -- and the U1 arms SURVIVED the replace — this is the one that catches a bad reproduction
--   SELECT prosrc LIKE '%promote_master_to_definitive()%' AS keeps_definitive_arm,
--          prosrc LIKE '%lens_type / lens_id are server-managed%' AS keeps_rescope_arm
--     FROM pg_proc WHERE proname='lens_versions_block_client_definitive_writes';
--
--   -- privileges
--   SELECT has_function_privilege('authenticated','public.lens_versions_block_client_definitive_writes()','EXECUTE') AS authed,
--          has_function_privilege('service_role','public.lens_versions_block_client_definitive_writes()','EXECUTE') AS svc;
