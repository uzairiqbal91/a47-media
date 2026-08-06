-- U1 (R1, R4) · The four writing constraints an operator CONFIRMED for a client, and the guard that
-- owns them.
--
-- APPLIED TO PROD 2026-08-06, ahead of the code deploy, and VERIFIED BY READING production rather
-- than by trusting the apply's success report:
--
--   before: md5(prosrc) = bcbb6277a3cacb546786771919a57193 (4497 bytes), 0 writer_* columns
--   after : md5(prosrc) = a176ea465c4087264da45bee25136099 (6745 bytes), 7 writer_* columns
--
-- The second hash is also what THIS FILE's `$function$` body hashes to, so the checked-in text is
-- the deployed text. Recompute it before believing that:
--
--   python3 -c "import re,hashlib,sys; s=open(sys.argv[1]).read(); \
--     b='\n'+re.search(r'AS \\\$function\\\$\n(.*?)\n\\\$function\\\$;',s,re.S).group(1)+'\n'; \
--     print(hashlib.md5(b.encode()).hexdigest(), len(b))" \
--     supabase/migrations/20260807_lens_writer_constraints_columns.sql
--
-- Every one of the 126 existing `lens_versions` rows came out with all seven columns NULL, which is
-- R9 holding: the workspaces already carrying a Definitive lens keep publishing on house defaults
-- and no backfill is required.
--
-- To replay by hand (a fresh database, or a rollback-then-reapply):
--
--   set -a; . ./.env.local; set +a
--   /opt/homebrew/opt/postgresql@17/bin/psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" \
--     -f supabase/migrations/20260807_lens_writer_constraints_columns.sql
--
-- ─── Do not trust a header in this family (measured, 2026-08-06) ───
--
-- The sibling `20260806_lens_client_confirmation_columns.sql` still says "NOT APPLIED" and was
-- already live on production: `md5(prosrc)` for the guard matched that file's `$function$` body
-- byte for byte (bcbb6277a3cacb546786771919a57193, 4497 bytes). A header records an intention at
-- the moment of writing; `pg_proc` records what is deployed. Compare the hash — including this
-- header's, which is a claim like any other.
--
-- ─── Why BEFORE the deploy, and why applying early is safe ───
--
-- Same argument as the sibling. Running it after opens a window in which shipped code reads and
-- writes seven columns that do not exist: `loadConfirmedConstraints` fails on every onboarding page
-- load (caught, but it costs an ops alert and hides any real confirmation), the pipeline's widened
-- `lens_versions` select 500s the whole generation path, and `recordConfirmedConstraints` 500s on
-- every attempt — so the operator is shown an affordance that cannot work.
--
-- Applying first costs nothing, because this file is INERT against the currently-deployed code:
--   * all seven columns are nullable with no default, so every existing INSERT keeps working;
--   * the guard's new arms name only columns this file itself creates, so no existing write can
--     trip them; and
--   * every application writer to `lens_versions` runs as `service_role`, which the guard's outer
--     `auth.role()` condition skips entirely.
--
-- ─── What these columns are ───
--
-- Four values an operator CONFIRMED are this publication's writing constraints, plus who confirmed
-- them and when. Best-effort extraction (`deriveConstraintsFromLens`) PRE-FILLS the operator's card
-- and never reaches a consumer (R5); what lands here is what a person looked at and accepted.
--
-- They are what licenses the writer prompt to say the limits came from this publication's lens (R7),
-- and — once the enforcement plan lands — what its counting rules rewrite copy against. A wrong
-- value here is not a bad suggestion; it is an instruction. Hence a human, not a regex: four review
-- rounds on PR #526 failed to make regexes decide whether a cue governs a particular number, and 24
-- of 45 realistic lens lines produce a wrong answer.
--
-- Confirming is NEVER a gate (R3, KD4). Promotion to Definitive and the workspace unlock do not read
-- these columns and must not start to. A client with nothing confirmed resolves to house defaults,
-- which every consumer treats as a real answer (R6).
--
-- ─── Version binding is the row itself (KTD1, R4) ───
--
-- The record lives on the `lens_versions` row, so "which prose was confirmed" cannot drift — it is
-- that row's identity. `master-lens-saver` builds a fresh payload and names each preserved key
-- individually, so a `json_payload` field would be silently DROPPED on every lens edit; adding a
-- preserve line instead would carry values onto prose they were never confirmed against. Those are
-- R4's two failure directions, and they are the same bidirectional divergence ENG-173 removed from
-- this very table. Columns give R4 by construction: an edit inserts a new version whose columns are
-- NULL.
--
-- ─── Why this file must rewrite the guard (the whole reason it is not just an ALTER TABLE) ───
--
-- `lens_versions` carries a blanket GRANT to anon/authenticated, and `lens_versions_update_own` has
-- a USING clause with NO WITH CHECK (see 20260805_lens_definitive_guard_and_uniqueness.sql). So
-- every column on this table is client-writable unless a trigger names it. An unguarded
-- `writer_max_sentence_words` is a number any token-bearing owner can write into a prompt that will
-- shortly be allowed to REWRITE copy against it, under a heading asserting their own lens asked for
-- it.
--
-- ─── But the guard does NOT protect the app path (KTD3) ───
--
-- `createStaffWorkspaceSession` hands back a **service-role** client, so `auth.role()` is
-- `service_role` on every staff route and this trigger never fires there. Review the write path in
-- `src/lib/clients/lens-writer-constraints.ts` as if the trigger did not exist: the workspace → lens
-- → version scoping inside the helper is the only control on that path.
--
-- `CREATE OR REPLACE FUNCTION` replaces the ENTIRE body. The U1 and R35 arms below are reproduced
-- verbatim — comments and all — from the deployed function, with only the clauses marked "R1" added.
-- The reproduction was checked against production, not against the checked-in file:
--
--   SELECT md5(prosrc) FROM pg_proc WHERE proname='lens_versions_block_client_definitive_writes';
--   -- bcbb6277a3cacb546786771919a57193 on 2026-08-06, == the sibling migration's body
--
-- A silent divergence here does not fail loudly — it re-opens R16/R30/R35 while this file reports
-- success.
--
-- ─── The two arms differ, and the difference is the point ───
--
-- INSERT uses `IS NOT NULL`. Note this is the right test for the two BOOLEAN columns as well, and
-- it is NOT the `is_definitive` arm's `IS TRUE`: `writer_forbid_body_questions = false` is a CLAIM
-- ("an operator confirmed this publication allows rhetorical questions in body text"), not an
-- absence. `IS TRUE` would let an owner forge exactly half of every boolean claim.
--
-- UPDATE pins BOTH directions with `IS DISTINCT FROM`. Writing a constraint is forgery; CLEARING one
-- silently returns a client to house defaults — the same defect wearing the opposite sign, and the
-- quieter of the two, because nothing about the resulting copy says a limit went missing.
--
-- ─── No CHECK constraints, deliberately ───
--
-- The plausibility bands live in the confirmation route, which is the only writer this trigger
-- leaves standing. A CHECK here would be a second copy of a product judgement that will move, and
-- this repo's scar tissue is specifically about forgotten CHECK widenings 500-ing inserts
-- (`ai_videos.model`, `ai_images.size`); `ai_voice_generations.model` records the opposite decision
-- taken on purpose for the same reason.
--
-- ─── Rollback: ONE transaction, not two steps ───
--
-- Both orders are unsafe as two separate psql invocations — restoring the old guard first leaves the
-- columns unguarded for as long as the operator takes to run the second command, and dropping the
-- columns first makes every write to `lens_versions` raise against a guard naming columns that no
-- longer exist. Run this instead; the DDL's ACCESS EXCLUSIVE lock is held until COMMIT, so no
-- session can write the unguarded columns at any point:
--
--   BEGIN;
--     -- 1. The R35 guard body, verbatim and UNMODIFIED, from
--     --    20260806_lens_client_confirmation_columns.sql. Paste it here rather than \i-ing that
--     --    file: \i cannot run inside this transaction block from a -f script.
--     CREATE OR REPLACE FUNCTION public.lens_versions_block_client_definitive_writes() ... ;
--     DROP TRIGGER IF EXISTS lens_versions_block_client_definitive_writes_trg ON public.lens_versions;
--     CREATE TRIGGER lens_versions_block_client_definitive_writes_trg
--       BEFORE INSERT OR UPDATE ON public.lens_versions
--       FOR EACH ROW EXECUTE FUNCTION public.lens_versions_block_client_definitive_writes();
--     REVOKE ALL ON FUNCTION public.lens_versions_block_client_definitive_writes() FROM PUBLIC, anon, authenticated;
--     GRANT EXECUTE ON FUNCTION public.lens_versions_block_client_definitive_writes() TO service_role;
--
--     -- 2. Only now drop the columns. The FK goes with writer_constraints_confirmed_by.
--     ALTER TABLE public.lens_versions
--       DROP COLUMN IF EXISTS writer_max_sentence_words,
--       DROP COLUMN IF EXISTS writer_max_paragraph_sentences,
--       DROP COLUMN IF EXISTS writer_forbid_body_questions,
--       DROP COLUMN IF EXISTS writer_forbid_body_exclamations,
--       DROP COLUMN IF EXISTS writer_constraints_confirmed_at,
--       DROP COLUMN IF EXISTS writer_constraints_confirmed_by,
--       DROP COLUMN IF EXISTS writer_constraints_confirmed_by_name;
--   COMMIT;
--
-- UNRECOVERABLE: the DROP destroys every confirmation recorded since the apply. Dump them first if
-- any exist and are worth keeping:
--
--   \copy (SELECT id, lens_id, version_number, writer_max_sentence_words,
--                 writer_max_paragraph_sentences, writer_forbid_body_questions,
--                 writer_forbid_body_exclamations, writer_constraints_confirmed_at,
--                 writer_constraints_confirmed_by, writer_constraints_confirmed_by_name
--            FROM public.lens_versions WHERE writer_constraints_confirmed_at IS NOT NULL)
--     TO 'writer-constraints-backup.csv' CSV HEADER
--
-- Undoing only a BAD GUARD (not removing the feature) is step 1 alone: the app keeps working on
-- whatever is stored and nothing is destroyed.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The columns. Four values, three attribution. All nullable with no default, so a row that
--    omits them has claimed NOTHING — which is what makes "unconfirmed" a state the reader can
--    see rather than a value it has to guess at.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.lens_versions
  -- The four confirmed values. `writer_` prefixed because they govern the WRITER's prompt and the
  -- enforcement filter, not the lens document — and because `max_sentence_words` unqualified on a
  -- table that also stores prose would read as a fact about the prose.
  ADD COLUMN IF NOT EXISTS writer_max_sentence_words integer,
  ADD COLUMN IF NOT EXISTS writer_max_paragraph_sentences integer,
  -- FORBID, not ALLOW. The in-memory `DerivedConstraints` shape these resolve into carries
  -- `forbidBodyQuestions` / `forbidBodyExclamations`, and matching it 1:1 means no polarity flip
  -- exists anywhere between this column and the rendered block. An inversion is a one-character
  -- defect that reads as correct and produces the exact opposite instruction.
  ADD COLUMN IF NOT EXISTS writer_forbid_body_questions boolean,
  ADD COLUMN IF NOT EXISTS writer_forbid_body_exclamations boolean,
  -- When the operator confirmed. This is the DISCRIMINANT the resolver keys on: "confirmed" is a
  -- non-null timestamp here, never "some value column happens to be non-null" — a partial write
  -- must not read as a confirmation.
  ADD COLUMN IF NOT EXISTS writer_constraints_confirmed_at timestamptz,
  -- Which STAFF user confirmed. The audit half — never client-supplied.
  ADD COLUMN IF NOT EXISTS writer_constraints_confirmed_by uuid,
  -- Denormalised at write time, mirroring `client_confirmation_recorded_by_name`. There is no FK
  -- from lens_versions to publishers for this column, so a join could not resolve it; without the
  -- denormalisation the card would render a uuid.
  ADD COLUMN IF NOT EXISTS writer_constraints_confirmed_by_name text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lens_versions_writer_constraints_confirmed_by_fkey'
  ) THEN
    ALTER TABLE public.lens_versions
      ADD CONSTRAINT lens_versions_writer_constraints_confirmed_by_fkey
      FOREIGN KEY (writer_constraints_confirmed_by)
      REFERENCES auth.users(id)
      -- SET NULL, not CASCADE: a staff member leaving must not delete the constraints the writer
      -- is running on. The denormalised name survives, so the record stays readable.
      ON DELETE SET NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.lens_versions.writer_constraints_confirmed_at IS
  'R1/R4: when an operator confirmed the four writing constraints for THIS version. NULL = unconfirmed, which resolves to house defaults. Never gates promotion or unlock.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. The guard, REPRODUCED IN FULL, extended to cover the seven new columns.
--    Everything between here and the trigger is verbatim from the DEPLOYED function (== the body in
--    20260806_lens_client_confirmation_columns.sql) except the clauses marked "R1".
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

      -- R1 (writer constraints). Same shape as the R35 arm, and `IS NOT NULL` is load-bearing on
      -- the two BOOLEANS too: `writer_forbid_body_questions = false` asserts that an operator
      -- confirmed this publication permits rhetorical questions in body text. That is a claim, not
      -- an absence, and an `IS TRUE` test would leave exactly half of every boolean forgeable.
      IF NEW.writer_max_sentence_words IS NOT NULL
        OR NEW.writer_max_paragraph_sentences IS NOT NULL
        OR NEW.writer_forbid_body_questions IS NOT NULL
        OR NEW.writer_forbid_body_exclamations IS NOT NULL
        OR NEW.writer_constraints_confirmed_at IS NOT NULL
        OR NEW.writer_constraints_confirmed_by IS NOT NULL
        OR NEW.writer_constraints_confirmed_by_name IS NOT NULL
      THEN
        RAISE EXCEPTION 'lens_versions writer-constraint columns are server-managed; confirm through the writer-constraints route'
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

      -- R1 (writer constraints). BOTH directions, for the same reason and one worse: writing a
      -- constraint puts a number in front of the writer that the client never stated, and CLEARING
      -- one silently returns that client to house defaults. The second is the quieter failure —
      -- the copy simply reads differently, and nothing about it says a limit went missing.
      IF NEW.writer_max_sentence_words              IS DISTINCT FROM OLD.writer_max_sentence_words
        OR NEW.writer_max_paragraph_sentences       IS DISTINCT FROM OLD.writer_max_paragraph_sentences
        OR NEW.writer_forbid_body_questions         IS DISTINCT FROM OLD.writer_forbid_body_questions
        OR NEW.writer_forbid_body_exclamations      IS DISTINCT FROM OLD.writer_forbid_body_exclamations
        OR NEW.writer_constraints_confirmed_at      IS DISTINCT FROM OLD.writer_constraints_confirmed_at
        OR NEW.writer_constraints_confirmed_by      IS DISTINCT FROM OLD.writer_constraints_confirmed_by
        OR NEW.writer_constraints_confirmed_by_name IS DISTINCT FROM OLD.writer_constraints_confirmed_by_name
      THEN
        RAISE EXCEPTION 'lens_versions writer-constraint columns are server-managed'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.lens_versions_block_client_definitive_writes() IS
  'BEFORE INSERT OR UPDATE on lens_versions. Only service_role (or a claim-less ops session) may set is_definitive, move a version between lenses/types, write the R35 client-confirmation columns, or write the R1 writer-constraint columns. R16, R30, R35, R1.';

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
--   -- all seven columns present and nullable
--   SELECT column_name, is_nullable, data_type FROM information_schema.columns
--    WHERE table_name='lens_versions' AND column_name LIKE 'writer_%' ORDER BY 1;
--
--   -- the guard body carries BOTH new arms (expect 2)
--   SELECT (SELECT count(*) FROM regexp_matches(prosrc,'writer-constraint columns are server-managed','g')) AS arms
--     FROM pg_proc WHERE proname='lens_versions_block_client_definitive_writes';
--
--   -- still BEFORE INSERT OR UPDATE (tgtype bits 2|4|16)
--   SELECT pg_get_triggerdef(oid) FROM pg_trigger
--    WHERE tgname='lens_versions_block_client_definitive_writes_trg';
--
--   -- and the EARLIER arms SURVIVED the replace — this is the one that catches a bad reproduction
--   SELECT prosrc LIKE '%promote_master_to_definitive()%' AS keeps_definitive_arm,
--          prosrc LIKE '%lens_type / lens_id are server-managed%' AS keeps_rescope_arm,
--          (SELECT count(*) FROM regexp_matches(prosrc,'client-confirmation columns are server-managed','g')) AS keeps_r35_arms
--     FROM pg_proc WHERE proname='lens_versions_block_client_definitive_writes';
--
--   -- privileges
--   SELECT has_function_privilege('authenticated','public.lens_versions_block_client_definitive_writes()','EXECUTE') AS authed,
--          has_function_privilege('service_role','public.lens_versions_block_client_definitive_writes()','EXECUTE') AS svc;
